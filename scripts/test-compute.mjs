import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {interpreter} from '../runtime/compute.mjs'

const cwd=fileURLToPath(new URL('../',import.meta.url))
const python=interpreter()
const options={cwd,env:{...process.env,PYTHONPATH:fileURLToPath(new URL('../accelerator',import.meta.url)),
  OPENBLAS_NUM_THREADS:'4',OMP_NUM_THREADS:'4',MKL_NUM_THREADS:'4'}}
const status=JSON.parse(execFileSync(python,['-I','-B','accelerator/worker.py','--status'],options))
if (!status.numpy) throw Error('缺少依赖，请先执行 npm run setup:compute')
if (process.env.DESK_TEST_CUDA==='1' && !status.cuda) throw Error('当前环境不支持 CUDA 测试')
console.log('Python',status.python,'NumPy',status.numpy,process.env.DESK_TEST_CUDA==='1' ? status.name : 'CPU')
const dir='src'
execFileSync(python,['-B','-m','unittest','discover','-v','-s',dir,'-p','test_*.py'],{...options,stdio:'inherit'})
