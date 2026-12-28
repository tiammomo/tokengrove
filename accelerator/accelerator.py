"""Small, synchronous CUDA driver binding for the packaged lab kernels only.

No compiler or GPU runtime is needed for the CPU path. Each job owns a fresh
process and context. Destroying that context releases its modules and buffers.
"""
import ctypes as C
import sys
import os
import json


def progress(*, history, epochs):
    """Report only training metrics. The final result remains on stdout."""
    if os.getenv("DESK_REPORT_PROGRESS") == "1":
        data = json.dumps({"history": history, "epochs": epochs}, allow_nan=False)
        print("desk-progress " + data, file=sys.stderr, flush=True)


class DeviceError(RuntimeError):
    pass


def _check(code):
    if code == 2:
        raise DeviceError("显存不足，请缩小计算规模或改用 CPU。")
    if code:
        raise DeviceError(f"CUDA 驱动返回错误 {code}。请检查驱动或切换到 CPU。")


def _driver():
    try:
        lib = C.WinDLL("nvcuda.dll") if sys.platform == "win32" else C.CDLL("libcuda.so.1")
        _check(lib.cuInit(0))
        return lib
    except (OSError, AttributeError) as exc:
        raise DeviceError("没有找到 CUDA 驱动，可使用 CPU 运行。") from exc


def probe():
    driver = _driver()
    device, major, minor = C.c_int(), C.c_int(), C.c_int()
    _check(driver.cuDeviceGet(C.byref(device), 0))
    _check(driver.cuDeviceComputeCapability(C.byref(major), C.byref(minor), device))
    name = C.create_string_buffer(256)
    _check(driver.cuDeviceGetName(name, len(name), device))
    return {"name": name.value.decode(errors="replace"), "capability": f"{major.value}.{minor.value}",
            "cuda": major.value >= 8}


class Cuda:
    def __enter__(self):
        self.driver = _driver()
        self.context = C.c_void_p()
        self.buffers = {}
        self.modules = {}
        _check(self.driver.cuCtxCreate_v2(C.byref(self.context), 0, 0))
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        code = self.driver.cuCtxDestroy_v2(self.context)
        self.buffers.clear()
        self.modules.clear()
        if not exc_type:
            _check(code)

    def alloc(self, size):
        size = int(size)
        free, total = C.c_size_t(), C.c_size_t()
        _check(self.driver.cuMemGetInfo_v2(C.byref(free), C.byref(total)))
        if size <= 0 or sum(self.buffers.values()) + size > 3 * 1024**3 or size + 256 * 1024**2 > free.value:
            raise DeviceError("超过本次任务可用显存，请缩小规模或使用 CPU。")
        ptr = C.c_void_p()
        _check(self.driver.cuMemAlloc_v2(C.byref(ptr), C.c_size_t(size)))
        self.buffers[ptr.value] = size
        return ptr

    def _array(self, ptr, array):
        if (not array.flags.c_contiguous or array.dtype.hasobject or
                array.nbytes > self.buffers.get(ptr.value, -1)):
            raise DeviceError("数组必须连续且大小不能超过设备缓冲区。")
        return C.c_void_p(array.ctypes.data)

    def upload(self, ptr, array):
        _check(self.driver.cuMemcpyHtoD_v2(ptr, self._array(ptr, array), C.c_size_t(array.nbytes)))

    def download(self, array, ptr):
        if not array.flags.writeable:
            raise DeviceError("结果数组不可写。")
        _check(self.driver.cuMemcpyDtoH_v2(self._array(ptr, array), ptr, C.c_size_t(array.nbytes)))

    def kernel(self, source, name):
        if source not in self.modules:
            module = C.c_void_p()
            code = source.encode() if isinstance(source, str) else source
            _check(self.driver.cuModuleLoadData(C.byref(module), code))
            self.modules[source] = module
        fn = C.c_void_p()
        _check(self.driver.cuModuleGetFunction(C.byref(fn), self.modules[source], name.encode()))
        return fn

    def launch(self, fn, grid, block, *args):
        pointers = (C.c_void_p * len(args))(*(C.addressof(a) for a in args))
        _check(self.driver.cuLaunchKernel(fn, *map(int, grid), *map(int, block), 0, None, pointers, None))

    def sync(self):
        _check(self.driver.cuCtxSynchronize())
