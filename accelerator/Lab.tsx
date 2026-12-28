import * as React from 'react'
import * as deskUI from '../packages/web/state'
import { Cpu, Gpu, LoaderCircle, TriangleAlert, CircleStop, RefreshCw, X } from 'lucide-react'
import './Lab.module-view.css'

export default deskUI.view(
  'Lab',
  ($input, $send) => {
    return () => (
      <>
        <main {...deskUI.attributeProps($input)} className={'lab-workbench'}>
          <div className={'lab-wrap'}>
            <header className={'lab-heading'}>
              <div>
                <h1>{deskUI.text($input.title)}</h1>
                <p>{deskUI.text($input.subtitle)}</p>
              </div>
              {!$input.browser ? (
                <div className={'lab-row lab-devices'}>
                  {$input.lab.busy ? (
                    <React.Fragment>
                      <span role={'status'} className={'lab-running'}>
                        <LoaderCircle size={15} />
                        {!$input.lab.stage
                          ? '正在提交计算任务'
                          : $input.lab.stage.state === 'waiting'
                            ? '排队第 ' +
                              $input.lab.stage.position +
                              ' 位 · 已等待 ' +
                              Math.floor($input.lab.stage.ms / 1000) +
                              ' 秒'
                            : '正在计算 · ' + Math.floor($input.lab.stage.ms / 1000) + ' 秒'}
                      </span>
                      <button
                        className={'lab-button'}
                        onClick={($event: any) => {
                          $input.lab.cancel()
                        }}
                      >
                        <CircleStop size={15} />
                        {'取消'}
                      </button>
                    </React.Fragment>
                  ) : !$input.lab.status && $input.lab.online ? (
                    <span role={'status'} className={'lab-tip'}>
                      {'正在检测设备…'}
                    </span>
                  ) : $input.lab.status?.ready ? (
                    <React.Fragment>
                      {$input.lab.id !== 'gpu' ? (
                        <span className={'lab-tip lab-hardware'}>
                          {deskUI.text(
                            $input.lab.device === 'cuda'
                              ? $input.lab.status.gpu?.name || $input.lab.status.name
                              : $input.lab.status.cpu.name,
                          )}
                        </span>
                      ) : null}
                      <div role={'group'} aria-label={'计算设备'} className={'lab-device'}>
                        <button
                          aria-pressed={$input.lab.device === 'cpu'}
                          onClick={($event: any) => {
                            $input.lab.device = 'cpu'
                          }}
                        >
                          <Cpu size={16} />
                          {'CPU'}
                        </button>
                        <button
                          disabled={!$input.lab.status.cuda}
                          aria-pressed={$input.lab.device === 'cuda'}
                          title={
                            $input.lab.status.cuda
                              ? '使用本机 CUDA 驱动'
                              : '当前驱动或显卡不支持当前 CUDA 内核'
                          }
                          onClick={($event: any) => {
                            $input.lab.device = 'cuda'
                          }}
                        >
                          <Gpu size={17} />
                          {'CUDA'}
                        </button>
                      </div>
                    </React.Fragment>
                  ) : null}
                </div>
              ) : null}
            </header>
            {!$input.browser && (!$input.lab.online || ($input.lab.status && !$input.lab.status.ready)) ? (
              <div role={'alert'} className={'lab-banner'}>
                <TriangleAlert size={17} />
                {!$input.lab.online ? (
                  <span>{'连接计算服务失败，请从本机 TokenGrove 入口重新打开。'}</span>
                ) : (
                  <span>
                    {'未检测到计算环境。请在项目目录执行 '}
                    <code>{'npm run setup:compute'}</code>
                    {'，再重新检测。'}
                  </span>
                )}
                <button
                  className={'lab-button'}
                  onClick={($event: any) => {
                    $input.lab.refresh(true)
                  }}
                >
                  <RefreshCw size={14} />
                  {'重新检测'}
                </button>
              </div>
            ) : null}
            {$input.lab.error ? (
              <div role={'alert'} className={'lab-banner'}>
                <TriangleAlert size={17} />
                <span>{deskUI.text($input.lab.error)}</span>
                <button
                  aria-label={'关闭提示'}
                  onClick={($event: any) => {
                    $input.lab.error = ''
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            ) : null}
            {$input.children}
          </div>
        </main>
      </>
    )
  },
  () => ({ browser: false }),
)
