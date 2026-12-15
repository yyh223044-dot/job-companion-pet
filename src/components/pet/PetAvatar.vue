<script setup lang="ts">
import { computed } from 'vue'
import type { PetState } from '../../stores/pet'
import ShizukuLive2D from './ShizukuLive2D.vue'

export type DockEdge = 'left' | 'right' | 'top' | 'bottom'

const props = defineProps<{
  /** UI 态：idle / listening / thinking / error / viewing_jd / happy */
  state: PetState
  docked?: boolean
  dockEdge: DockEdge | null
  passthrough?: boolean
  dragging?: boolean
}>()

const isDocked = computed(() => Boolean(props.docked))

const rootClass = computed(() => ({
  'pet-avatar--docked': isDocked.value,
  'pet-avatar--passthrough': Boolean(props.passthrough),
  'pet-avatar--dragging': Boolean(props.dragging),
  ...(props.dockEdge ? { [`pet-avatar--dock-${props.dockEdge}`]: true } : {}),
  [`pet-avatar--${props.state}`]: true
}))

/** 竖条时旋转图案，让眼睛朝向屏幕内侧。 */
const stripOrientClass = computed(() => {
  if (!props.dockEdge) return null
  return `pet-avatar__strip--${props.dockEdge}`
})
</script>

<template>
  <!--
    展开：雫 Live2D。
    收纳：固定细条图案（不裁切模型），点击展开。
  -->
  <div class="pet-avatar" :class="rootClass">
    <ShizukuLive2D
      v-if="!isDocked"
      class="pet-avatar__live2d"
      :docked="false"
      :dock-edge="null"
    />

    <div v-else class="pet-avatar__strip" :class="stripOrientClass" aria-hidden="true">
      <svg class="pet-avatar__strip-art" viewBox="0 0 140 18" xmlns="http://www.w3.org/2000/svg">
        <!-- 底条 -->
        <rect class="strip-bg" x="0" y="0" width="140" height="18" rx="9" />
        <!-- 中间高光 -->
        <rect class="strip-shine" x="8" y="3" width="124" height="5" rx="2.5" />
        <!-- 固定「雫」示意：两只眼睛 + 刘海弧 -->
        <path class="strip-bangs" d="M58 4 Q70 1 82 4" fill="none" />
        <circle class="strip-eye" cx="64" cy="10" r="2.4" />
        <circle class="strip-eye" cx="76" cy="10" r="2.4" />
        <circle class="strip-shine-dot" cx="63.2" cy="9.2" r="0.7" />
        <circle class="strip-shine-dot" cx="75.2" cy="9.2" r="0.7" />
        <path class="strip-mouth" d="M67 13.5 Q70 15 73 13.5" fill="none" />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.pet-avatar {
  --dock-thickness: 18px;
  --dock-length: 140px;
  width: 152px;
  height: 152px;
  position: relative;
  overflow: hidden;
  flex: none;
  box-sizing: border-box;
  -webkit-app-region: no-drag;
  user-select: none;
  touch-action: none;
  cursor: grab;
}

.pet-avatar__live2d {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.pet-avatar__strip {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.pet-avatar__strip-art {
  width: 140px;
  height: 18px;
  display: block;
  overflow: visible;
}

.strip-bg {
  fill: #6ec4d4;
}

.strip-shine {
  fill: rgba(255, 255, 255, 0.28);
}

.strip-bangs {
  stroke: #3d8fa0;
  stroke-width: 1.8;
  stroke-linecap: round;
}

.strip-eye {
  fill: #2a4a52;
}

.strip-shine-dot {
  fill: #ffffff;
}

.strip-mouth {
  stroke: #2a4a52;
  stroke-width: 1.3;
  stroke-linecap: round;
}

.pet-avatar--docked {
  cursor: pointer;
  overflow: visible;
}

/* 上下：横条；左右：竖条（旋转同一图案） */
.pet-avatar--dock-top,
.pet-avatar--dock-bottom {
  width: var(--dock-length);
  height: var(--dock-thickness);
}

.pet-avatar--dock-left,
.pet-avatar--dock-right {
  width: var(--dock-thickness);
  height: var(--dock-length);
}

/* 竖条朝屏幕内侧：左边面朝右，右边面朝左 */
.pet-avatar__strip--left .pet-avatar__strip-art {
  transform: rotate(90deg);
  transform-origin: center;
}

.pet-avatar__strip--right .pet-avatar__strip-art {
  transform: rotate(-90deg);
  transform-origin: center;
}

.pet-avatar__strip--top .pet-avatar__strip-art {
  transform: rotate(180deg);
}

.pet-avatar--passthrough {
  outline: 2px dashed rgba(255, 255, 255, 0.75);
  outline-offset: 2px;
  border-radius: 28px;
}

.pet-avatar--passthrough.pet-avatar--docked {
  border-radius: 9px;
}

.pet-avatar--dragging {
  cursor: grabbing;
}
</style>
