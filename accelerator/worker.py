"""One bounded request on stdin, one JSON response on stdout. No network listener."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from accelerator import DeviceError, probe

ENGINES = ("llm",)


def status():
    info = {"python": sys.version.split()[0], "numpy": None, "cuda": False}
    try:
        import numpy
        info["numpy"] = numpy.__version__
    except ImportError:
        return info
    if os.getenv("DESK_CPU_ONLY") == "1":
        return info
    try:
        info.update(probe())
    except (DeviceError, AttributeError):
        pass
    return info


def dispatch(request):
    desk = request.get("id")
    device = request.get("device")
    params = request.get("params")
    if desk not in ENGINES or device not in ("cpu", "cuda") or not isinstance(params, dict):
        raise ValueError("请选择有效的工作台、设备和计算参数。")
    if device == "cuda" and (os.getenv("DESK_CPU_ONLY") == "1" or not probe()["cuda"]):
        raise DeviceError("当前 CUDA 内核需要计算能力 8.0 或以上，请选择 CPU。")
    folder = HERE.parent / "src"
    sys.path.insert(0, str(folder))
    spec = importlib.util.spec_from_file_location("engine", folder / "engine.py")
    engine = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = engine
    spec.loader.exec_module(engine)
    start = time.perf_counter()
    result = engine.run(params, device)
    return {"result": result, "engineMs": round((time.perf_counter() - start) * 1000, 3)}


def main():
    if sys.argv[1:] == ["--status"]:
        return status()
    try:
        request = json.loads(sys.stdin.buffer.read(8 * 1024**2 + 1))
        if not isinstance(request, dict):
            raise ValueError("任务必须是 JSON 对象。")
        return dispatch(request)
    except (ValueError, DeviceError) as exc:
        return {"error": str(exc)[:320]}
    except (KeyError, TypeError, OverflowError, RecursionError):
        return {"error": "请检查计算参数的类型和取值范围。"}
    except ImportError:
        return {"error": "本机计算环境缺少依赖。请在项目目录执行 npm run setup:compute。"}
    except MemoryError:
        return {"error": "可用内存不足，请降低样本数量。"}


if __name__ == "__main__":
    try:
        response = json.dumps(main(), ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    except Exception:
        if os.getenv("DESK_DEBUG") == "1":
            raise
        response = json.dumps({"error": "本次计算未完成。请检查计算环境或缩小规模重试。"})
    sys.stdout.buffer.write(response.encode("utf-8"))
