// Run each task in a disposable process with a single shared compute slot.
import {execFile} from 'node:child_process'
import {createInterface} from 'node:readline'
import {existsSync, mkdtempSync, rm, statSync} from 'node:fs'
import {join} from 'node:path'
import {availableParallelism, cpus, freemem, tmpdir, totalmem} from 'node:os'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const worker = fileURLToPath(new URL('../accelerator/worker.py',import.meta.url))
const windows = process.platform === 'win32'
const local = fileURLToPath(new URL(windows ? '../.venv/Scripts/python.exe' : '../.venv/bin/python',import.meta.url))
const bundled = fileURLToPath(new URL(windows ? './python/python.exe' : './python/bin/python3',import.meta.url))
export const interpreter = () => process.env.DESK_PYTHON || (existsSync(bundled) ? bundled : existsSync(local) ? local : windows ? 'python' : 'python3')
// Neither a probe nor KernelGauge's elementwise CPU baseline uses a BLAS thread pool.
const parallelism=String(Math.min(4,availableParallelism()))
function env(id) {
  const threads=id && id!=='gpu' && id!=='video' ? parallelism : '1'
  return {...process.env, OPENBLAS_NUM_THREADS:threads, MKL_NUM_THREADS:threads, OMP_NUM_THREADS:threads}
}
const engines = new Set(['llm'])
const bodyLimit = 8 * 1024 ** 2
const setup = '请在项目目录执行 npm run setup:compute，完成后重新检测环境。'
const fields = 'name,driver_version,memory.total,memory.used,memory.free,utilization.gpu,power.draw,power.limit,temperature.gpu,clocks.current.graphics'
const cpu = {name:cpus()[0]?.model?.trim() || 'CPU', threads:cpus().length}
const numeric = text => Number.isFinite(parseFloat(text)) ? parseFloat(text) : null

export function parseMetrics(row) {
  const [name,driver,...values]=row.trim().split(/,\s*/)
  if (!name || !driver || values.length!==8) return null
  const [total,used,free,util,power,limit,temperature,clock]=values.map(numeric)
  return {name,driver,total,used,free,util,power,limit,temperature,clock}
}
async function metrics(run) {
  if(process.env.DESK_CPU_ONLY==='1') return null
  try {
    const stdout = await promisify(run)('nvidia-smi',['-i','0','--query-gpu='+fields,'--format=csv,noheader,nounits'],
      {timeout:3000,maxBuffer:4096})
    return parseMetrics(stdout)
  } catch { return null }
}
// The portable Python distribution ships without bytecode. Share only imported
// modules' bytecode between disposable workers, never data or interpreter state.
function computeSession(runProcess) {
  let cache, args, closing=false
  const children=new Set()
  function cleanup() {
    if (!closing || !cache || children.size) return
    rm(cache,{recursive:true,force:true,maxRetries:3},err=>{
      if (err && process.env.DESK_DEBUG==='1') console.error('清理计算缓存失败',err.code)
    })
    cache=null
  }
  // Include device probes in shutdown. Even a stalled driver query should not
  // keep the application open or delay the next probe indefinitely.
  function run(program,parameters,options,callback) {
    const child=runProcess(program,parameters,{windowsHide:true,killSignal:'SIGKILL',...options},callback)
    children.add(child)
    child.once('close',()=>{
      children.delete(child)
      cleanup()
    })
    return child
  }
  function launch(extra,options,callback) {
    if (!args) {
      try {
        // Windows inherits the parent ACL: use the profile's own Temp even
        // when TEMP points at a common drive. POSIX mkdtemp creates mode 0700.
        const parent=windows ? join(process.env.LOCALAPPDATA,'Temp') : tmpdir()
        if (!windows) {
          const {mode,uid}=statSync(parent)
          if ((uid!==0 && uid!==process.getuid()) || ((mode & 0o022) && !(mode & 0o1000)))
            throw Error('不使用共享的可改名目录')
        }
        cache=mkdtempSync(join(parent,'tokengrove-python-'))
        args=['-I','-X','pycache_prefix='+cache,worker]
      } catch { args=['-I','-B',worker] }
    }
    return run(interpreter(),[...args,...extra],options,callback)
  }
  function close() {
    closing=true
    for (const child of children) child.kill('SIGKILL')
    cleanup()
  }
  return {launch,close,metrics:()=>metrics(run)}
}

async function environment(launch) {
  try {
    const stdout=await promisify(launch)(['--status'],{env:env(),timeout:10000,maxBuffer:4096})
    const info=JSON.parse(stdout)
    if (!info || typeof info!=='object' || Array.isArray(info)) throw Error()
    return info
  } catch { return {python:null,numpy:null,cuda:false} }
}
function cached(fn,ttl) {
  let pending, expires=0
  return (refresh=false) => {
    if (!pending || performance.now()>=expires || (refresh && expires!==Infinity)) {
      expires=Infinity
      pending=fn().then(value=>{
        expires=performance.now()+ttl(value)
        return value
      },err=>{
        expires=0
        throw err
      })
    }
    return pending
  }
}

function send(res, status, data) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"})
  res.end(JSON.stringify(data))
}

function execute(launch, job, callback) {
  const child=launch([],
    {env:{...env(job.id),DESK_REPORT_PROGRESS:job.id==='train'?'1':'0'},timeout:90000,maxBuffer:16*1024**2},
    (err,stdout,stderr)=>{
      if (process.env.DESK_DEBUG==='1' && stderr) console.error(stderr.slice(-1500))
      if (err) return callback(err.code==='ENOENT' ? 503 : err.killed ? 504 : 500, {
        error:err.code==='ENOENT' ? setup : err.killed ? '计算超时或结果过大，请缩小规模重试。' : '计算进程退出，请检查本机环境。'
      })
      let out
      try { out=JSON.parse(stdout) } catch { /* Reject incomplete worker output below. */ }
      if (!out || (!out.result && !out.error))
        return callback(500,{error:'计算结果无法读取，请重新运行。'})
      callback(out.error ? 400 : 200,out)
    })
  if (job.id==='train' && job.token && child.stderr) {
    const updates=createInterface({input:child.stderr})
    updates.on('line',line=>{
      if (!line.startsWith('desk-progress ') || line.length>4096) return
      try {
        const {history,epochs}=JSON.parse(line.slice('desk-progress '.length))
        if (Array.isArray(history) && history.length<=25 && Number.isInteger(epochs)) {
          job.progress={history,epochs}
        }
      } catch { /* Diagnostics and incomplete lines are never sent to the page. */ }
    })
  }
  // Some spawn failures yield a child with no streams before execFile
  // invokes its error callback. Do not turn that into a second failure.
  child.stdin?.on('error',()=>{})
  child.stdin?.end(job.body)
  job.body=null
  return child
}

export function createCompute({runProcess=execFile}={}) {
  const session=computeSession(runProcess)
  const readGPU=cached(session.metrics,()=>500)
  // Package versions change infrequently. CPU/RAM, queue, progress and device
  // metrics keep their own update cadence. Retry failed checks promptly.
  const readEnv=cached(()=>environment(session.launch),info=>info.numpy?30000:1000)
  const receiving=new Set()
  let running=null, closed=false
  const queue=[], history=[]
  // Measure durations with the monotonic clock. Wall time is for display only.
  const elapsed=start=>Math.round(performance.now()-start)
  function record(job,state,ms=0) {
    history.unshift({id:job.id,device:job.device,at:job.at ?? Date.now(),ms,
      waitMs:job.waitMs ?? elapsed(job.created),state})
    if(history.length>20) history.pop()
  }
  function next() {
    if (running || closed) return
    const job=queue.shift()
    if (!job) return
    if (job.res.destroyed) {
      record(job,'cancelled')
      return next()
    }
    running=job
    job.start=performance.now()
    job.at=Date.now()
    job.waitMs=Math.round(job.start-job.created)
    function finish(status,out) {
      if (running!==job) return
      const ms=elapsed(job.start)
      record(job,job.cancelled?'cancelled':status===200?'done':'error',ms)
      running=null
      try {
        if (!job.cancelled) send(job.res,status,{...out,ms,waitMs:job.waitMs})
      } finally { next() }
    }
    try {
      job.child=execute(session.launch,job,finish)
    } catch {
      // execFile can throw before a ChildProcess exists (e.g. OS resource
      // exhaustion). A failed launch must not permanently own the only slot.
      finish(503,{error:'无法启动计算进程，请检查本机资源和 Python 环境。'})
    }
  }
  async function handle(req,res,origin) {
    const fail=(code,error)=>send(res,code,{error})
    if (closed) return fail(503,'计算服务已停止。')
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || req.headers.host!==new URL(origin).host ||
        req.socket.remoteAddress!=='127.0.0.1' || (req.headers.origin && req.headers.origin!==origin) ||
        req.headers['x-desk-lab']!=='1') return fail(403,'请从本机工作台进入。')
    if (req.url==='/accelerator/status') {
      if (req.method!=='GET') return fail(405,'只支持读取设备信息。')
      const refresh=req.headers['x-desk-recheck']==='1'
      const [info,gpu]=await Promise.all([readEnv(refresh),readGPU()])
      if (closed) return fail(503,'计算服务已停止。')
      const active=running && {id:running.id,device:running.device,ms:elapsed(running.start)}
      const token=req.headers['x-desk-job']
      const position=token ? queue.findIndex(job=>job.token===token) : -1
      const mine=position>=0 ? {state:'waiting',position:position+1,ms:elapsed(queue[position].created)}
        : token && token===running?.token ? {state:'running',ms:active.ms} : null
      if (mine?.state==='running') active.progress=running.progress
      return send(res,200,{...info,mine,ready:!!info.numpy,asr:!!(process.env.DESK_ASR_PORT && process.env.DESK_ASR_MODEL),gpu,
        cpu:{...cpu,free:freemem(),total:totalmem()},at:Date.now(),active,waiting:queue.length,history})
    }
    if (req.url!=='/accelerator/run') return fail(404,'没有这个计算任务接口。')
    if (req.method!=='POST') return fail(405,'请提交计算任务参数。')
    if (req.headers.origin!==origin) return fail(403,'只允许本机页面提交计算任务。')
    if (req.headers['content-type']?.split(';')[0]!=='application/json') return fail(415,'需要 JSON 参数。')
    if (Number(req.headers['content-length'])>bodyLimit) return fail(413,'请求超过 8 MiB。')
    // Count in-flight uploads and environment checks before buffering up to
    // 8 MiB each. A burst of duplicate submissions must not fill the queue.
    const token=req.headers['x-desk-job']
    if (token && (running?.token===token || queue.some(job=>job.token===token) ||
        [...receiving].some(ticket=>ticket.token===token)))
      return fail(409,'任务编号已在使用，请勿重复提交。')
    if (receiving.size+queue.length+Number(!!running)>=4)
      return fail(429,'计算任务队列已满，请稍后重试。')
    const ticket={res,token}
    receiving.add(ticket)
    let job
    try {
      const chunks=[]
      let bytes=0
      for await (const chunk of req.iterator({destroyOnReturn:false})) {
        bytes+=chunk.length
        if (bytes>bodyLimit) return fail(413,'请求超过 8 MiB。')
        chunks.push(chunk)
      }
      if (res.destroyed || closed) return
      const body=chunks.length===1 ? chunks[0] : Buffer.concat(chunks,bytes)
      chunks.length=0
      let input
      try { input=JSON.parse(body) } catch { return fail(400,'JSON 格式有误。') }
      if (!engines.has(input?.id) || !['cpu','cuda'].includes(input.device) ||
          !input.params || typeof input.params!=='object' || Array.isArray(input.params))
        return fail(400,'请检查工作台和设备选择。')
      const {id,device}=input
      input=null
      // A shared cold probe can take up to ten seconds. Clients that leave
      // during that time must release their body, token and queue slot now,
      // without cancelling the probe still used by other clients.
      const {promise:disconnected,resolve:detach}=Promise.withResolvers()
      res.once('close',detach)
      let info
      try { info=await Promise.race([readEnv(),disconnected]) }
      finally { res.off('close',detach) }
      if (!info || res.destroyed || closed) return
      if (!info.numpy) return fail(503,setup)
      if (device==='cuda' && !info.cuda) return fail(400,'当前无法使用 CUDA，请选择 CPU。')
      job={res,body,token,id,device,created:performance.now()}
    } catch (error) {
      if (!req.aborted && !res.destroyed) throw error
      return
    } finally {
      receiving.delete(ticket)
    }
    res.once('close',()=>{
      if (res.writableEnded) return
      if (running===job) {
        job.cancelled=true
        job.child.kill('SIGKILL')
      } else {
        const index=queue.indexOf(job)
        if(index>=0) {
          queue.splice(index,1)
          record(job,'cancelled')
        }
      }
    })
    queue.push(job)
    next()
  }
  function close() {
    closed=true
    for(const ticket of receiving) send(ticket.res,503,{error:'计算服务已停止。'})
    for(const job of queue.splice(0)) send(job.res,503,{error:'计算服务已停止。'})
    if(running) {
      running.cancelled=true
      send(running.res,503,{error:'计算已停止。'})
    }
    session.close()
  }
  return {handle,close}
}

export function labDevServer() {
  return {name:'desk-lab-local',configureServer(server){
    const compute=createCompute()
    server.httpServer?.once('close',compute.close)
    server.middlewares.use((req,res,next)=>{
      if(!['/accelerator/status','/accelerator/run'].includes(req.url)) return next()
      const origin='http://127.0.0.1:'+req.socket.localPort
      compute.handle(req,res,origin).catch(()=>send(res,500,{error:'本地计算请求中断。'}))
    })
  }}
}
