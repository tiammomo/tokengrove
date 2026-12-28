import {spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const cwd=fileURLToPath(new URL('../',import.meta.url))
const windows=process.platform==='win32'
const python=windows?'.venv/Scripts/python.exe':'.venv/bin/python'
function run(cmd,args) {
  const result=spawnSync(cmd,args,{cwd,stdio:'inherit'})
  if (result.error || result.status!==0) {
    console.error('本机计算环境安装失败，请确认已安装 Python 3.12 及以上版本和 venv，或安装 uv 后重试。')
    process.exit(1)
  }
}
const uv=spawnSync('uv',['--version'],{stdio:'ignore'}).status===0
if (!existsSync(new URL('../'+python,import.meta.url))) {
  if (uv) run('uv',['venv','--python','3.12','.venv'])
  else run(windows?'python':'python3',['-m','venv','.venv'])
}
if (uv) run('uv',['pip','install','--python',python,'-r','accelerator/requirements.txt'])
else run(python,['-m','pip','install','-r','accelerator/requirements.txt'])
run(python,['-I','-B','accelerator/worker.py','--status'])
console.log('\n本机计算环境已就绪。使用 npm start 打开工作台。')
