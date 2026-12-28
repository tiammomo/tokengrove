import * as React from 'react'
import * as deskUI from '../packages/web/state'
import { ArrowRight, Boxes, ChartNoAxesCombined, Play } from 'lucide-react'
import Lab from '../accelerator/Lab.tsx'
import { useLab } from '../accelerator/lab'
import Budget from './Budget.tsx'
import './App.module-view.css'

export default deskUI.view('App', ($input, $send) => {
  const lab = useLab('llm')
  const models = {
    orders: '微型 · 订单流转',
    service: '微型 · 服务排障',
    ollama: '本机 Ollama',
    gateway: '本机 OpenAI 兼容网关',
  }
  const prompts = {
    orders: ['订单已支付，', '订单已发货，', '订单已取消，', '库存不足，'],
    service: ['通知发送失败，', '请求耗时过长，', '缓存已经过期，', '消息出现积压，'],
  }
  const form = deskUI.store({
    model: 'orders',
    prompt: prompts.orders[0],
    steps: 24,
    bits: 32,
    batch: 1,
    cache: false,
    temperature: 0,
  })
  const external = deskUI.derive(() => !Object.hasOwn(prompts, form.model))
  const ack = deskUI.cell(false),
    selected = deskUI.handle(null),
    history = deskUI.handle([]),
    pos = deskUI.cell(0)
  const token = deskUI.derive(() => selected.value?.trace?.[pos.value])
  const pair = deskUI.derive(
    () =>
      selected.value &&
      history.value.find(
        (v) => v.key === selected.value.key && v.config.cache !== selected.value.config.cache,
      ),
  )
  const context = deskUI.derive(() =>
    [...selected.value.input, ...selected.value.outputs[0]].slice(0, token.value.length),
  )
  const projected = deskUI.derive(() => {
    const n = [...form.prompt].length,
      steps = form.steps
    return form.batch * (form.cache ? n + steps - 1 : n * steps + (steps * (steps - 1)) / 2)
  })
  const precision = (n) => (n === 32 ? 'FP32' : 'INT' + n)
  const kib = (n) => (n / 1024).toFixed(2) + ' KiB'
  const percent = (n) => (n * 100).toFixed(1) + '%'
  let id = 0
  deskUI.track(
    () => form.model,
    (model) => {
      ack.value = false
      form.prompt = prompts[model]?.[0] || ''
      selected.value = null
      lab.error = ''
    },
  )
  function choose(row) {
    selected.value = row
    pos.value = 0
  }
  async function infer() {
    if (!form.prompt.trim() || (external.value && !ack.value)) return
    const { model, prompt, temperature, steps, cache, ...other } = form
    const params = {
      model,
      prompt,
      temperature,
      steps,
    }
    const key = JSON.stringify([lab.device, params, other])
    const data = await lab.run(
      external.value
        ? params
        : {
            ...params,
            cache,
            ...other,
          },
    )
    if (!data) return
    if (data.external) {
      choose(data)
      return
    }
    const row = {
      ...data,
      key,
      id: ++id,
    }
    history.value = [row, ...history.value].slice(0, 8)
    choose(row)
  }
  return () => (
    <>
      <Lab
        {...deskUI.attributeProps($input)}
        data-ui-067f1235={''}
        lab={lab}
        title={'语言模型推理'}
        subtitle={'接入本机模型服务，或使用内置模型对比 KV 缓存与量化配置。'}
      >
        <div data-ui-067f1235={''} className={'lab-grid'}>
          <form
            data-ui-067f1235={''}
            className={'lab-panel lab-fields'}
            onSubmit={($event: any) => {
              $event.preventDefault()
              deskUI.invoke(infer, $event)
            }}
          >
            <h2 data-ui-067f1235={''}>{'推理配置'}</h2>
            <fieldset data-ui-067f1235={''} disabled={lab.busy} className={'lab-fields'}>
              <label data-ui-067f1235={''} className={'lab-field'}>
                {'模型 '}
                <select
                  data-ui-067f1235={''}
                  value={form.model ?? ''}
                  aria-label={'模型'}
                  onChange={($event: any) => {
                    form.model = $event.target.value
                  }}
                >
                  {deskUI.entries(models).map(([label, id], $index0) => (
                    <option data-ui-067f1235={''} key={id} value={id}>
                      {deskUI.text(label)}
                    </option>
                  ))}
                </select>
              </label>
              <label data-ui-067f1235={''} className={'lab-field'}>
                {deskUI.text(external.value ? '输入提示词' : '续写开头')}{' '}
                <textarea
                  data-ui-067f1235={''}
                  value={form.prompt ?? ''}
                  rows={3}
                  required={true}
                  maxLength={external.value ? 512 : 48}
                  placeholder={external.value ? '输入要发给本机服务的内容' : '试试下方示例'}
                  onChange={($event: any) => {
                    form.prompt = $event.target.value
                  }}
                />
              </label>
              {!external.value ? (
                <div data-ui-067f1235={''} className={'lab-row examples'}>
                  {deskUI.entries(prompts[form.model]).map(([q], $index1) => (
                    <button
                      data-ui-067f1235={''}
                      key={q}
                      type={'button'}
                      onClick={($event: any) => {
                        form.prompt = q
                      }}
                    >
                      {deskUI.text(q.slice(0, -1))}
                    </button>
                  ))}
                </div>
              ) : null}
              <div data-ui-067f1235={''} className={'options'}>
                <label data-ui-067f1235={''} className={'lab-field'}>
                  {deskUI.text(external.value ? '生成上限' : '生成词元数')}{' '}
                  <select
                    data-ui-067f1235={''}
                    value={form.steps ?? ''}
                    aria-label={external.value ? '生成上限' : '生成词元数'}
                    onChange={($event: any) => {
                      form.steps = deskUI.numberInput($event.target.value)
                    }}
                  >
                    {deskUI.entries([8, 16, 24, 32, 64]).map(([n], $index2) => (
                      <option data-ui-067f1235={''} key={n} value={n}>
                        {deskUI.text(n)}
                      </option>
                    ))}
                  </select>
                </label>
                <label data-ui-067f1235={''} className={'lab-field'}>
                  {'采样温度 '}
                  <select
                    data-ui-067f1235={''}
                    value={form.temperature ?? ''}
                    aria-label={'采样温度'}
                    onChange={($event: any) => {
                      form.temperature = deskUI.numberInput($event.target.value)
                    }}
                  >
                    {deskUI.entries([0, 0.5, 1, 1.5]).map(([t], $index3) => (
                      <option data-ui-067f1235={''} key={t} value={t}>
                        {deskUI.text(t || '0 · 贪心')}
                      </option>
                    ))}
                  </select>
                </label>
                {!external.value ? (
                  <React.Fragment>
                    <label data-ui-067f1235={''} className={'lab-field'}>
                      {'权重量化 '}
                      <select
                        data-ui-067f1235={''}
                        value={form.bits ?? ''}
                        aria-label={'权重量化'}
                        onChange={($event: any) => {
                          form.bits = deskUI.numberInput($event.target.value)
                        }}
                      >
                        {deskUI.entries([32, 8, 4]).map(([n], $index4) => (
                          <option data-ui-067f1235={''} key={n} value={n}>
                            {deskUI.text(precision(n))}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label data-ui-067f1235={''} className={'lab-field'}>
                      {'并行序列数 '}
                      <select
                        data-ui-067f1235={''}
                        value={form.batch ?? ''}
                        aria-label={'并行序列数'}
                        onChange={($event: any) => {
                          form.batch = deskUI.numberInput($event.target.value)
                        }}
                      >
                        {deskUI.entries([1, 2, 4, 8]).map(([n], $index5) => (
                          <option data-ui-067f1235={''} key={n} value={n}>
                            {deskUI.text(n)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </React.Fragment>
                ) : null}
              </div>
              {!external.value ? (
                <React.Fragment>
                  <label data-ui-067f1235={''} className={'toggle'}>
                    <input
                      data-ui-067f1235={''}
                      type={'checkbox'}
                      checked={!!form.cache}
                      onChange={($event: any) => {
                        form.cache = $event.target.checked
                      }}
                    />
                    {'启用 KV 缓存'}
                  </label>
                  <p data-ui-067f1235={''} className={'lab-tip'}>
                    {'模型将'}
                    {deskUI.text(
                      form.cache ? '复用已有键值，只投影新加入的字符。' : '在每一步重新投影完整前缀。',
                    )}
                    {'量化权重会先解包回 FP32 再参与计算。'}
                  </p>
                </React.Fragment>
              ) : (
                <React.Fragment>
                  <p data-ui-067f1235={''} className={'lab-tip'}>
                    {
                      '只向已配置的本机服务提交输入、生成上限和温度。实际设备和缓存由服务决定，顶部选择仅用于内置模型。'
                    }
                  </p>
                  <label data-ui-067f1235={''} className={'toggle'}>
                    <input
                      data-ui-067f1235={''}
                      type={'checkbox'}
                      checked={!!ack.value}
                      onChange={($event: any) => {
                        ack.value = $event.target.checked
                      }}
                    />
                    {'我已确认服务只走本机路由'}
                  </label>
                </React.Fragment>
              )}
              <button
                data-ui-067f1235={''}
                type={'submit'}
                disabled={!lab.status?.ready || !form.prompt.trim() || (external.value && !ack.value)}
                className={'lab-button primary'}
              >
                <Play data-ui-067f1235={''} size={15} />
                {deskUI.text(lab.busy ? '推理中…' : '运行推理')}
              </button>
            </fieldset>
          </form>
          <div data-ui-067f1235={''} className={'lab-fields results'}>
            {external.value ? (
              <React.Fragment>
                {selected.value?.external ? (
                  <section data-ui-067f1235={''} className={'lab-panel lab-fields'}>
                    <h2 data-ui-067f1235={''}>{deskUI.text(selected.value.model)}</h2>
                    <p data-ui-067f1235={''} className={'response'}>
                      {deskUI.text(selected.value.output)}
                    </p>
                    <p data-ui-067f1235={''} className={'lab-tip'}>
                      {'请求总耗时 '}
                      {deskUI.text(selected.value.ms.toFixed(1))}
                      {' ms · '}
                      {deskUI.text(
                        selected.value.tokens == null
                          ? '服务未报告词元数'
                          : selected.value.tokens + ' 个输出词元',
                      )}
                      {selected.value.rate ? (
                        <React.Fragment>
                          {' · '}
                          {deskUI.text(selected.value.rate.toFixed(2))}
                          {' 词元/秒（含请求开销）'}
                        </React.Fragment>
                      ) : null}
                    </p>
                  </section>
                ) : null}
                <section data-ui-067f1235={''} className={'lab-panel lab-fields'}>
                  <h2 data-ui-067f1235={''}>
                    {'连接 '}
                    {deskUI.text(models[form.model])}
                  </h2>
                  {form.model === 'ollama' ? (
                    <p data-ui-067f1235={''}>
                      {'启动 TokenGrove 前设置 '}
                      <code data-ui-067f1235={''}>{'DESK_OLLAMA_MODEL'}</code>
                      {' 为本机已安装的模型名。仅连接 '}
                      <code data-ui-067f1235={''}>{'127.0.0.1:11434/api/generate'}</code>
                      {'。'}
                    </p>
                  ) : (
                    <p data-ui-067f1235={''}>
                      {'启动 TokenGrove 前设置 '}
                      <code data-ui-067f1235={''}>{'DESK_LLM_GATEWAY_MODEL'}</code>
                      {' 和 '}
                      <code data-ui-067f1235={''}>{'DESK_LLM_GATEWAY_PORT'}</code>
                      {'。如需要凭证，在服务端设置 '}
                      <code data-ui-067f1235={''}>{'DESK_LLM_GATEWAY_KEY'}</code>
                      {'。路径固定为 '}
                      <code data-ui-067f1235={''}>{'/v1/chat/completions'}</code>
                      {'。'}
                    </p>
                  )}
                  <p data-ui-067f1235={''} className={'lab-tip'}>
                    {
                      '只允许 IPv4 回环地址。服务本身可能转发请求，请核对上游地址并避免输入敏感信息。内置微型模型支持离线运行。'
                    }
                  </p>
                </section>
              </React.Fragment>
            ) : (
              <React.Fragment>
                {!selected.value ? (
                  <section data-ui-067f1235={''} className={'lab-panel lab-fields'}>
                    <div data-ui-067f1235={''} className={'lab-row spread'}>
                      <h2 data-ui-067f1235={''} className={'lab-row'}>
                        <Boxes data-ui-067f1235={''} size={18} />
                        {'逐字预测'}
                      </h2>
                      <span data-ui-067f1235={''} className={'lab-tip'}>
                        {'字符级 · 单头注意力 · 48 维'}
                      </span>
                    </div>
                    <div data-ui-067f1235={''} className={'prompt'}>
                      {deskUI.entries([...form.prompt]).map(([c, i], $index6) => (
                        <span data-ui-067f1235={''} key={i}>
                          {deskUI.text(c)}
                        </span>
                      ))}
                      <ArrowRight data-ui-067f1235={''} size={17} />
                      <strong data-ui-067f1235={''}>{'?'}</strong>
                    </div>
                    <div data-ui-067f1235={''} className={'estimate'}>
                      <div data-ui-067f1235={''}>
                        {'输入长度'}
                        <b data-ui-067f1235={''}>
                          {deskUI.text([...form.prompt].length)}
                          {' 字'}
                        </b>
                      </div>
                      <div data-ui-067f1235={''}>
                        {'计划生成'}
                        <b data-ui-067f1235={''}>
                          {deskUI.text(form.batch * form.steps)}
                          {' 词元'}
                        </b>
                      </div>
                      <div data-ui-067f1235={''}>
                        {'预计 KV 投影'}
                        <b data-ui-067f1235={''}>
                          {deskUI.text(form.prompt.trim() ? projected.value : '—')}
                          {' 词元'}
                        </b>
                      </div>
                    </div>
                    <p data-ui-067f1235={''} className={'lab-tip'}>
                      {
                        '内置微型模型基于四句固定语料，无法回答通用问题。点击输出字符可查看候选词和注意力分布。'
                      }
                    </p>
                  </section>
                ) : (
                  <section data-ui-067f1235={''} className={'lab-panel lab-fields'}>
                    <div data-ui-067f1235={''} className={'lab-row spread'}>
                      <h2 data-ui-067f1235={''}>
                        {'生成结果 · #'}
                        {deskUI.text(selected.value.id)}
                      </h2>
                      <span data-ui-067f1235={''} className={'lab-tip'}>
                        {deskUI.text(models[selected.value.config.model])}
                        {' · '}
                        {deskUI.text(selected.value.device.toUpperCase())}
                        {' · '}
                        {deskUI.text(precision(selected.value.config.bits))}
                        {' · KV '}
                        {deskUI.text(selected.value.config.cache ? '开' : '关')}
                      </span>
                    </div>
                    <div data-ui-067f1235={''} role={'status'} className={'estimate'}>
                      <div data-ui-067f1235={''}>
                        {'首词延迟'}
                        <b data-ui-067f1235={''}>
                          {deskUI.text(selected.value.firstMs.toFixed(2))}
                          {' ms'}
                        </b>
                      </div>
                      <div data-ui-067f1235={''}>
                        {'总吞吐量'}
                        <b data-ui-067f1235={''}>
                          {deskUI.text(Math.round(selected.value.rate).toLocaleString())}
                          {' 词元/秒'}
                        </b>
                      </div>
                      <div data-ui-067f1235={''}>
                        {'KV 投影'}
                        <b data-ui-067f1235={''}>
                          {deskUI.text(selected.value.projected)}
                          {' 词元'}
                        </b>
                      </div>
                    </div>
                    <div data-ui-067f1235={''} className={'tokens'}>
                      <span data-ui-067f1235={''}>{deskUI.text(selected.value.input)}</span>
                      {deskUI.entries(selected.value.trace).map(([item, i], $index7) => (
                        <button
                          data-ui-067f1235={''}
                          key={i}
                          aria-label={'第 ' + (i + 1) + ' 个输出词元 ' + item.char}
                          aria-pressed={pos.value === i}
                          onClick={($event: any) => {
                            pos.value = i
                          }}
                        >
                          {deskUI.text(item.char)}
                        </button>
                      ))}
                    </div>
                    {selected.value.unknown ? (
                      <p data-ui-067f1235={''} className={'lab-tip'}>
                        {deskUI.text(selected.value.unknown)}
                        {' 个字不在词表中，以 � 代替。可使用提供的示例开头重试。'}
                      </p>
                    ) : null}
                    {selected.value.outputs.length > 1 ? (
                      <details data-ui-067f1235={''}>
                        <summary data-ui-067f1235={''}>
                          {'全部 '}
                          {deskUI.text(selected.value.outputs.length)}
                          {' 条并行输出'}
                        </summary>
                        <ol data-ui-067f1235={''}>
                          {deskUI.entries(selected.value.outputs).map(([value, i], $index8) => (
                            <li data-ui-067f1235={''} key={i}>
                              {deskUI.text(value)}
                            </li>
                          ))}
                        </ol>
                      </details>
                    ) : null}
                    <div data-ui-067f1235={''} className={'inspect'}>
                      <div data-ui-067f1235={''}>
                        <h3 data-ui-067f1235={''}>
                          {'第 '}
                          {deskUI.text(pos.value + 1)}
                          {' 步 · 候选词概率'}
                        </h3>
                        {deskUI.entries(token.value.top).map(([[word, p]], $index9) => (
                          <div data-ui-067f1235={''} key={word} className={'bar'}>
                            <b data-ui-067f1235={''}>{deskUI.text(word)}</b>
                            <span data-ui-067f1235={''}>
                              <i
                                data-ui-067f1235={''}
                                style={deskUI.styles({
                                  width: percent(p),
                                })}
                              />
                            </span>
                            {deskUI.text(percent(p))}
                          </div>
                        ))}
                      </div>
                      <div data-ui-067f1235={''}>
                        <h3 data-ui-067f1235={''}>
                          {'预测「'}
                          {deskUI.text(token.value.char)}
                          {'」时的注意力'}
                        </h3>
                        <div data-ui-067f1235={''} className={'heatmap'}>
                          {deskUI.entries(token.value.attention).map(([v, i], $index10) => (
                            <span
                              data-ui-067f1235={''}
                              key={i}
                              title={context.value[i] + ' · ' + percent(v)}
                              style={deskUI.styles({
                                '--level': 6 + v * 85 + '%',
                              })}
                            >
                              {deskUI.text(context.value[i])}
                            </span>
                          ))}
                        </div>
                        <p data-ui-067f1235={''} className={'lab-tip'}>
                          {'颜色越深，注意力权重越高。仅展示第一条序列。'}
                        </p>
                      </div>
                    </div>
                    <div data-ui-067f1235={''} className={'lab-tip'}>
                      {' 解码 '}
                      {deskUI.text(selected.value.ms.toFixed(2))}
                      {' ms · KV 缓存 '}
                      {deskUI.text(kib(selected.value.cacheBytes))}
                      {' · '}
                      {deskUI.text(selected.value.weights.toLocaleString())}
                      {' 个权重，占 '}
                      {deskUI.text(kib(selected.value.packedBytes))}
                      {' · 最大量化误差 '}
                      {deskUI.text(selected.value.maxError.toFixed(4))}
                      <br data-ui-067f1235={''} />
                      {
                        ' 计时包括采样和记录注意力，不含模型拟合。缓存保存在主存中，CUDA 模式加速投影矩阵乘法。 '
                      }
                    </div>
                  </section>
                )}
                {history.value.length ? (
                  <section data-ui-067f1235={''} className={'lab-panel lab-fields'}>
                    <div data-ui-067f1235={''} className={'lab-row spread'}>
                      <h2 data-ui-067f1235={''} className={'lab-row'}>
                        <ChartNoAxesCombined data-ui-067f1235={''} size={18} />
                        {'运行对照'}
                      </h2>
                      <span data-ui-067f1235={''} className={'lab-tip'}>
                        {'当前页最近 8 次 · 点击查看'}
                      </span>
                    </div>
                    <div data-ui-067f1235={''} className={'history'}>
                      {deskUI.entries(history.value).map(([row], $index11) => (
                        <button
                          data-ui-067f1235={''}
                          key={row.id}
                          aria-pressed={selected.value === row}
                          onClick={($event: any) => {
                            choose(row)
                          }}
                        >
                          <b data-ui-067f1235={''}>
                            {'#'}
                            {deskUI.text(row.id)}
                            {' · '}
                            {deskUI.text(precision(row.config.bits))}
                          </b>
                          <span data-ui-067f1235={''}>
                            {deskUI.text(row.config.batch)}
                            {' 路 · KV '}
                            {deskUI.text(row.config.cache ? '开' : '关')}
                          </span>
                          <span data-ui-067f1235={''}>
                            {deskUI.text(row.projected)}
                            {' 次投影'}
                          </span>
                          <span data-ui-067f1235={''}>{deskUI.text(kib(row.packedBytes))}</span>
                          <b data-ui-067f1235={''}>
                            {deskUI.text(row.ms.toFixed(2))}
                            {' ms'}
                          </b>
                        </button>
                      ))}
                    </div>
                    {selected.value && pair.value ? (
                      <p data-ui-067f1235={''} className={'lab-tip'}>
                        {'与 #'}
                        {deskUI.text(pair.value.id)}
                        {' 对照，启用缓存后减少 '}
                        {deskUI.text(Math.abs(selected.value.projected - pair.value.projected))}
                        {' 个词元的 KV 投影。两次续写'}
                        {deskUI.text(
                          selected.value.outputs.every((line, i) => line === pair.value.outputs[i])
                            ? '完全一致。'
                            : '存在差异，请检查采样与浮点误差。',
                        )}
                      </p>
                    ) : (
                      <p data-ui-067f1235={''} className={'lab-tip'}>
                        {
                          '保持模型、设备、输入和其他参数相同，切换 KV 缓存再运行一次。上表容量指权重所占空间。'
                        }
                      </p>
                    )}
                  </section>
                ) : null}
              </React.Fragment>
            )}
            <Budget data-ui-067f1235={''} />
          </div>
        </div>
      </Lab>
    </>
  )
})
