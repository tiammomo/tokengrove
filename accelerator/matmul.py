"""A deliberately small matrix multiply for the local inference and training engines.

One CUDA thread computes one output. Copies are part of the measured time.
The fixed scratch buffers also cap allocations independently of input data.
"""
from contextlib import contextmanager
from ctypes import c_int

import numpy as np


_KERNEL = """
.version 7.0
.target sm_70
.address_size 64
.visible .entry gemm(.param .u64 a, .param .u64 b, .param .u64 out,
                     .param .u32 rows, .param .u32 cols, .param .u32 width){
    .reg .u64 pa,pb,pc,offset,stride;
    .reg .u32 tid,block,idx,r,c,i,k,n,m;
    .reg .f32 x,y,z;
    .reg .pred test;
    ld.param.u32 m,[rows];
    ld.param.u32 n,[cols];
    ld.param.u32 k,[width];
    mov.u32 tid,%tid.x;
    mov.u32 block,%ctaid.x;
    mad.lo.u32 idx,block,128,tid;
    div.u32 r,idx,n;
    setp.ge.u32 test,r,m;
    @test ret;
    rem.u32 c,idx,n;
    ld.param.u64 pa,[a];
    ld.param.u64 pb,[b];
    ld.param.u64 pc,[out];
    mul.lo.u32 i,r,k;
    mul.wide.u32 offset,i,4;
    add.u64 pa,pa,offset;
    mul.wide.u32 offset,c,4;
    add.u64 pb,pb,offset;
    mul.wide.u32 offset,idx,4;
    add.u64 pc,pc,offset;
    mul.wide.u32 stride,n,4;
    mov.f32 z,0f00000000;
    dot:
        ld.global.f32 x,[pa];
        ld.global.f32 y,[pb];
        fma.rn.f32 z,x,y,z;
        add.u64 pa,pa,4;
        add.u64 pb,pb,stride;
        sub.u32 k,k,1;
        setp.ne.u32 test,k,0;
        @test bra dot;
    st.global.f32 [pc],z;
    ret;
}
"""


@contextmanager
def multiplier(device):
    if device == 'cpu':
        yield np.matmul
        return
    if device != 'cuda':
        raise ValueError('请选择 CPU 或 CUDA。')
    from accelerator import Cuda

    with Cuda() as gpu:
        fn = gpu.kernel(_KERNEL, 'gemm')
        size = 1024 * 1024
        pa, pb, pc = (gpu.alloc(size) for _ in range(3))

        def multiply(left, right):
            a, b = (np.ascontiguousarray(v, dtype=np.float32) for v in (left, right))
            m, k = a.shape
            width, n = b.shape
            if width != k or min(m, n, k) <= 0 or max(a.nbytes, b.nbytes, m*n*4) > size:
                raise ValueError('矩阵尺寸超出支持范围。')
            out = np.empty((m, n), dtype=np.float32)
            gpu.upload(pa, a)
            gpu.upload(pb, b)
            gpu.launch(fn, ((m*n + 127)//128, 1, 1), (128, 1, 1), pa, pb, pc,
                       c_int(m), c_int(n), c_int(k))
            gpu.download(out, pc)
            return out

        yield multiply
