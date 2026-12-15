<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { init, type L2DInstance } from '../../vendor/l2d-nocsp.js'

const canvasRef = ref<HTMLCanvasElement | null>(null)
const failed = ref(false)
let l2d: L2DInstance | null = null

onMounted(async () => {
  const canvas = canvasRef.value
  if (!canvas) return
  // 使用项目内的 l2d，兼容 Cubism 6 核心；模型路径相对页面，保证 file:// 打包后也能找到。
  l2d = init(canvas)
  if (!l2d) {
    failed.value = true
    return
  }
  try {
    await l2d.load({
      path: './live2d/shizuku/shizuku.model3.json',
      logLevel: 'error'
    })
    l2d.playMotion('Idle')
  } catch (error) {
    failed.value = true
    console.error('雫模型加载失败', error)
  }
})

onUnmounted(() => {
  l2d?.destroy()
  l2d = null
})
</script>

<template>
  <!-- 仅展开态使用：官方样例雫半身。收纳细条为固定图案，不裁切本模型。 -->
  <div class="shizuku">
    <canvas
      ref="canvasRef"
      class="shizuku-canvas"
      :class="{ 'shizuku-canvas--failed': failed }"
    />
  </div>
</template>

<style scoped>
.shizuku {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  pointer-events: none;
}

.shizuku-canvas {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.shizuku-canvas--failed {
  outline: 1px dashed rgba(255, 255, 255, 0.6);
}
</style>
