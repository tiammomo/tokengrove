"""Offline character attention model plus explicitly configured loopback inference."""
import http.client
import json
import os
from time import perf_counter

import numpy as np

from matmul import multiplier

CORPORA = {
    'orders': [
        '订单已支付，仓库开始配货。商品打包后，快递员上门取件。',
        '订单已发货，包裹正在运输。快递员送达后，用户确认收货。',
        '订单已取消，系统释放库存。退款完成后，用户收到通知。',
        '库存不足，订单等待补货。商品入库后，仓库继续配货。',
    ],
    'service': [
        '通知发送失败，消息进入重试队列。服务恢复后，重新发送通知。',
        '请求耗时过长，检查服务日志。找到慢查询后，优化数据库索引。',
        '缓存已经过期，请求访问数据库。查询成功后，更新缓存。',
        '消息出现积压，检查消费速度。增加消费者后，队列逐渐清空。',
    ],
}
HEAD = 48
DEFAULTS = {'model': 'orders', 'prompt': '订单已支付，', 'steps': 24, 'bits': 32,
            'cache': True, 'batch': 1, 'temperature': 0}
EXTERNAL = ('ollama', 'gateway')


def parse(params):
    if not isinstance(params, dict) or set(params) - set(DEFAULTS):
        raise ValueError('请检查推理参数。')
    config = {**DEFAULTS, **params}
    if config['model'] not in (*CORPORA, *EXTERNAL):
        raise ValueError('不支持此模型。')
    external = config['model'] in EXTERNAL
    if external and set(params) & {'cache', 'bits', 'batch'}:
        raise ValueError('外接服务自行管理缓存、量化和批量。')
    prompt = config['prompt']
    limit = 512 if external else 48
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > limit:
        raise ValueError(f'请输入 1 到 {limit} 个字符。')
    if type(config['cache']) is not bool:
        raise ValueError('缓存开关应为布尔值。')
    choices = {'steps': (8, 16, 24, 32, 64, 256) if external else (8, 16, 24, 32, 64), 'bits': (32, 8, 4), 'batch': (1, 2, 4, 8),
               'temperature': (0, 0.5, 1, 1.5)}
    for key, options in choices.items():
        if type(config[key]) not in (int, float) or config[key] not in options:
            raise ValueError(f'不支持该参数值 · {key}')
        config[key] = options[options.index(config[key])]
    return config


def external_run(cfg):
    """Loopback only, no redirects, proxies, remote URLs, or user-provided headers."""
    is_gateway = cfg['model'] == 'gateway'
    headers = {'Content-Type': 'application/json'}
    if is_gateway:
        model = os.getenv('DESK_LLM_GATEWAY_MODEL')
        port_text = os.getenv('DESK_LLM_GATEWAY_PORT', '')
        if not model or not port_text.isdecimal() or not 1024 <= int(port_text) <= 65535:
            raise ValueError('请在 TokenGrove 启动环境中设置 DESK_LLM_GATEWAY_MODEL 和 DESK_LLM_GATEWAY_PORT。')
        port = int(port_text)
        key = os.getenv('DESK_LLM_GATEWAY_KEY')
        if key:
            headers['Authorization'] = 'Bearer ' + key
        path = '/v1/chat/completions'
        body = {'model': model, 'messages': [{'role': 'user', 'content': cfg['prompt']}],
                'temperature': cfg['temperature'], 'max_tokens': cfg['steps'], 'stream': False}
    else:
        model = os.getenv('DESK_OLLAMA_MODEL')
        if not model:
            raise ValueError('请先配置 DESK_OLLAMA_MODEL 并启动本机 Ollama。')
        port = 11434
        path = '/api/generate'
        body = {'model': model, 'prompt': cfg['prompt'], 'stream': False,
                'options': {'num_predict': cfg['steps'], 'temperature': cfg['temperature']}}
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=60)
    try:
        start = perf_counter()
        conn.request('POST', path, json.dumps(body).encode('utf-8'), headers)
        res = conn.getresponse()
        if res.status != 200:
            raise ValueError(f'本机推理服务返回 HTTP {res.status}，请检查模型和服务配置。')
        raw = res.read(1024*1024+1)
        elapsed = perf_counter() - start
        if len(raw) > 1024*1024:
            raise ValueError('本机推理服务响应过大，请缩短输出。')
    except (OSError, http.client.HTTPException, UnicodeError) as exc:
        raise ValueError('无法访问本机推理服务，请检查是否正在运行。') from exc
    finally:
        conn.close()
    try:
        answer = json.loads(raw)
        if is_gateway:
            text = answer['choices'][0]['message']['content']
            count = answer.get('usage', {}).get('completion_tokens')
        else:
            text = answer['response']
            count = answer.get('eval_count')
        if not isinstance(text, str) or not text:
            raise TypeError()
    except (AttributeError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise ValueError('本机服务未返回可显示的文本。') from exc
    count = count if type(count) is int and 0 <= count <= 1_000_000 else None
    return {'external': True, 'model': model, 'output': text, 'tokens': count,
            'ms': elapsed*1000, 'rate': count / elapsed if count else None}


def quantize(w, bits):
    """Symmetric per-matrix packing. Recover FP32 before arithmetic on both devices."""
    if bits == 32:
        return w, w.nbytes
    limit = 2**(bits-1)-1
    scale = np.float32(np.max(np.abs(w))/limit) or np.float32(1)
    q = np.rint(w.ravel()/scale).astype(np.int8)
    if bits == 8:
        packed = restored = q
    else:
        unsigned = np.pad(q + 7, (0, q.size % 2)).astype(np.uint8)
        packed = (unsigned[::2] << 4) | unsigned[1::2]
        pair = np.column_stack((packed >> 4, packed & 15))
        restored = pair.ravel()[:q.size].astype(np.int8) - 7
    return restored.reshape(w.shape).astype(np.float32) * scale, packed.nbytes + scale.nbytes


def attention(kv, query):
    """Only the final query is needed for next-token prediction."""
    k, value = np.split(kv, 2, axis=-1)
    scores = np.sum(k * query[:, None], axis=-1) / HEAD**0.5
    scores += np.arange(1 - kv.shape[1], 1, dtype=np.float32) * 0.65
    p = np.exp(scores - scores.max(axis=1, keepdims=True))
    p /= p.sum(axis=1, keepdims=True)
    return np.sum(value * p[:, :, None], axis=1), p


def build_model(corpus):
    # Keep queries and K/V projections frozen. Fit a next-character readout
    # on every prefix, with a small ridge penalty to handle repeated prefixes.
    chars = ['�'] + sorted(set(''.join(corpus)))
    ids = {char: i for i, char in enumerate(chars)}
    rng = np.random.default_rng(2005)
    vocab = len(chars)
    embedding = np.eye(vocab, dtype=np.float32)
    wkv = rng.normal(0, 0.7, (vocab, 2*HEAD)).astype(np.float32)
    wq = rng.normal(0, 0.3, (vocab, HEAD)).astype(np.float32)
    features, targets = [], []
    for i, line in enumerate(corpus):
        following = corpus[(i + 1) % len(corpus)]
        seq = [ids[c] for c in line + following]
        for pos in range(1, len(seq)):
            context, _ = attention(wkv[seq[:pos]][None], wq[seq[pos-1]][None])
            features.append(np.concatenate((embedding[seq[pos-1]], context[0])))
            targets.append(embedding[seq[pos]])
    x, y = np.array(features), np.array(targets)
    ridge = np.eye(x.shape[1], dtype=np.float32) * 0.015
    out = np.linalg.solve(x.T @ x + ridge, x.T @ y) * 12
    return chars, ids, embedding, [wq, wkv, out]


def run(params, device):
    c = parse(params)
    if c['model'] in EXTERNAL:
        return external_run(c)
    chars, ids, embedding, raw = build_model(CORPORA[c['model']])
    weights, sizes = zip(*(quantize(w, c['bits']) for w in raw))
    wq, wkv, output = weights
    batch, steps = c['batch'], c['steps']
    prompt = [ids.get(char, 0) for char in c['prompt']]
    seq = np.empty((batch, len(prompt) + steps), dtype=np.int32)
    seq[:, :len(prompt)] = prompt
    cached = np.empty((batch, seq.shape[1]-1, HEAD*2), np.float32) if c['cache'] else None
    rng = np.random.default_rng(312)
    trace = []
    projected = 0
    with multiplier(device) as mm:
        start = perf_counter()
        for index in range(steps):
            pos = len(prompt) + index
            first = pos-1 if c['cache'] and index else 0
            vectors = embedding[seq[:, first:pos]]
            projected += batch * (pos-first)
            new = mm(vectors.reshape(-1, len(chars)), wkv).reshape(batch, -1, 2*HEAD)
            if c['cache']:
                cached[:, first:pos] = new
                kv = cached[:, :pos]
            else:
                kv = new
            last = vectors[:, -1]
            context, attn = attention(kv, mm(last, wq))
            logits = mm(np.column_stack((last, context)), output)
            logits[:, 0] = -np.inf
            probs = np.exp((logits - logits.max(axis=1, keepdims=True)) / (c['temperature'] or 1))
            probs /= probs.sum(axis=1, keepdims=True)
            nxt = np.argmax(probs, axis=1)
            if c['temperature']:
                for i, p in enumerate(probs):
                    nxt[i] = rng.choice(len(chars), p=p)
            seq[:, pos] = nxt
            top = np.argsort(-probs[0])[:3]
            trace.append({'char': chars[nxt[0]], 'p': float(probs[0, nxt[0]]),
                          'top': [[chars[j], float(probs[0, j])] for j in top],
                          'attention': attn[0].tolist(), 'length': pos})
            if not index:
                first_ms = (perf_counter() - start) * 1000
        elapsed = perf_counter() - start
    return {
        'external': False, 'device': device, 'config': c, 'trace': trace,
        'outputs': [''.join(chars[token] for token in row[len(prompt):]) for row in seq],
        'input': ''.join(chars[token] for token in prompt), 'unknown': prompt.count(0),
        'projected': projected, 'cacheBytes': cached.nbytes if c['cache'] else 0,
        'weights': sum(w.size for w in raw), 'packedBytes': sum(sizes),
        'maxError': max(float(np.max(np.abs(w - q))) for w, q in zip(raw, weights)),
        'ms': elapsed*1000, 'firstMs': first_ms, 'rate': batch*steps / elapsed,
    }
