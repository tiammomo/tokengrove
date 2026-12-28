import json
import os
import unittest
from unittest.mock import patch

import numpy as np

import engine


class InferenceTest(unittest.TestCase):
    def test_greedy_and_kv_equivalence(self):
        for profile, prefix in [('orders','订单已支付，'), ('service','通知发送失败，')]:
            params = {'model': profile, 'prompt': prefix, 'batch': 2, 'steps': 16}
            cached = engine.run(dict(params, cache=True), 'cpu')
            plain = engine.run(dict(params, cache=False), 'cpu')
            self.assertEqual(cached['outputs'], plain['outputs'])
            self.assertEqual(len(cached['outputs']), 2)
            self.assertEqual(cached['projected'], 2 * (len(prefix)+15))
            self.assertEqual(plain['projected'], 2 * sum(range(len(prefix), len(prefix)+16)))
            self.assertEqual(cached['cacheBytes'], cached['projected'] * 2 * engine.HEAD * 4)
            self.assertEqual(plain['cacheBytes'], 0)
            for i, step in enumerate(cached['trace']):
                self.assertEqual(len(step['attention']), i + len(prefix))
                self.assertAlmostEqual(sum(step['attention']), 1, places=5)
            json.dumps(cached, allow_nan=False)
        self.assertTrue(engine.run({}, 'cpu')['outputs'][0].startswith('仓库开始配货'))

    def test_quantized_weights_and_odd_nibbles(self):
        w = np.array([[-1., 0., 1., 0.1, -0.9]], dtype=np.float32)
        for bits in [4, 8, 32]:
            q, size = engine.quantize(w,bits)
            self.assertEqual(q.shape, w.shape)
            self.assertEqual(size, {4:7, 8:9, 32:20}[bits])
            np.testing.assert_allclose(q, w, atol=0.08)
        r = engine.run({'temperature':0.5,'bits':4,'batch':8,'prompt':'🟢'},'cpu')
        self.assertEqual(r['unknown'],1)
        self.assertGreater(r['maxError'],0)
        self.assertLess(r['packedBytes'],r['weights'])

    @patch.dict(os.environ, {}, clear=True)
    @patch('engine.http.client.HTTPConnection')
    def test_no_unconfigured_requests(self, connection):
        for params in [{'bits':16}, {'prompt':' '}, {'steps':8192}, {'temperature':True},
                       {'batch':False}, {'cache':1}, {'model':'remote'}, {'prompt':'字'*49},
                       {'model':'ollama'}, {'model':'gateway'}, {'url':'http://example.invalid'},
                       {'model':'ollama', 'cache':False}]:
            with self.subTest(params=params), self.assertRaises(ValueError):
                engine.run(params, 'cpu')
        connection.assert_not_called()

    @patch.dict(os.environ, {'DESK_OLLAMA_MODEL':'my-model','DESK_LLM_GATEWAY_MODEL':'local',
                              'DESK_LLM_GATEWAY_PORT':'33002','DESK_LLM_GATEWAY_KEY':'fixture'})
    @patch('engine.http.client.HTTPConnection')
    def test_loopback_adapters_and_redirect_rejection(self, connection):
        conn = connection.return_value
        response = conn.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"response":"ok","eval_count":3}'
        r = engine.run({'model':'ollama','prompt':'hello'},'cpu')
        connection.assert_called_with('127.0.0.1',11434,timeout=60)
        self.assertEqual(conn.request.call_args.args[1],'/api/generate')
        self.assertEqual(r['tokens'],3)
        self.assertNotIn('Authorization',conn.request.call_args.args[3])
        response.read.return_value = b'{"choices":[{"message":{"content":"ok"}}]}'
        r = engine.run({'model':'gateway','prompt':'hello'},'cpu')
        self.assertEqual(r['output'],'ok')
        self.assertIsNone(r['rate'])
        connection.assert_called_with('127.0.0.1',33002,timeout=60)
        self.assertEqual(conn.request.call_args.args[1],'/v1/chat/completions')
        self.assertEqual(conn.request.call_args.args[3]['Authorization'],'Bearer fixture')
        self.assertNotIn('fixture',json.dumps(r))
        response.status = 307
        with self.assertRaisesRegex(ValueError,'HTTP 307'):
            engine.run({'model':'gateway'},'cpu')
        self.assertEqual(conn.request.call_count,3)
        self.assertEqual(conn.close.call_count,3)

    @unittest.skipUnless(os.getenv('DESK_TEST_CUDA') == '1', 'requires CUDA')
    def test_device_consistency(self):
        for bits in [4,8,32]:
            cfg = {'bits':bits, 'batch':2}
            for cache in [False, True]:
                params = dict(cfg,cache=cache)
                self.assertEqual(engine.run(params,'cpu')['outputs'],
                                 engine.run(params,'cuda')['outputs'])


if __name__ == '__main__':
    unittest.main()
