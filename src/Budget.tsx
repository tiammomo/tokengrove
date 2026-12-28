import * as React from 'react'
import * as deskUI from '../packages/web/state'
import { Calculator } from 'lucide-react'
import './Budget.module-view.css'

export default deskUI.view('Budget', ($input, $send) => {
  const budget = deskUI.store({
    layers: 32,
    heads: 8,
    dim: 128,
    context: 4096,
    batch: 1,
    bytes: 2,
  })
  const fields = [
    ['layers', '注意力层数', [12, 16, 24, 28, 32, 48, 64, 80]],
    ['heads', 'KV 头数', [1, 4, 8, 16, 32]],
    ['dim', '每头维度', [32, 48, 64, 80, 96, 128, 256]],
    ['context', '上下文长度', [512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]],
    ['batch', '并发序列', [1, 2, 4, 8, 16, 32]],
    ['bytes', '每元素字节', [1, 2, 4]],
  ]
  const bytes = deskUI.derive(() => Object.values(budget).reduce((size, n) => size * n, 2))
  return () => (
    <>
      <section {...deskUI.attributeProps($input)} data-ui-d95e1a83={''} className={'lab-panel lab-fields'}>
        <div data-ui-d95e1a83={''} className={'summary'}>
          <h2 data-ui-d95e1a83={''} className={'lab-row'}>
            <Calculator data-ui-d95e1a83={''} size={17} />
            {'KV 缓存估算'}
          </h2>
          <strong data-ui-d95e1a83={''}>
            {deskUI.text(
              bytes.value >= 2 ** 30
                ? (bytes.value / 2 ** 30).toFixed(2) + ' GiB'
                : (bytes.value / 2 ** 20).toFixed(2) + ' MiB',
            )}
          </strong>
        </div>
        <div data-ui-d95e1a83={''} className={'budget'}>
          {deskUI.entries(fields).map(([[key, name, options]], $index0) => (
            <label data-ui-d95e1a83={''} key={key} className={'lab-field'}>
              {deskUI.text(name)}{' '}
              <select
                data-ui-d95e1a83={''}
                value={budget[key] ?? ''}
                aria-label={name}
                onChange={($event: any) => {
                  budget[key] = $event.target.value
                }}
              >
                {deskUI.entries(options).map(([value], $index1) => (
                  <option data-ui-d95e1a83={''} key={value} value={value}>
                    {deskUI.text(value)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <p data-ui-d95e1a83={''} className={'lab-tip'}>
          {
            '按 K 和 V 两份数据计算，2 × 层数 × KV 头数 × 每头维度 × 上下文长度 × 并发序列 × 每元素字节。仅作独立估算，未计权重与工作区，不会分配显存。'
          }
        </p>
      </section>
    </>
  )
})
