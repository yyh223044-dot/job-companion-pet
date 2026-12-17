/**
 * 历史场景状态机保留接口；现行 UI 态以 `src/stores/pet.ts` 的 PetState 为准：
 * idle | listening | thinking | error | viewing_jd | happy。
 */

export type LegacySceneState = 'idle' | 'viewing_jd' | 'happy' | 'comfort' | 'docked'

export type PetEvent =
  | { type: 'DOCK' }
  | { type: 'UNDOCK' }
  | { type: 'VIEW_JD' }
  | { type: 'HIGH_MATCH' }
  | { type: 'COMFORT' }
  | { type: 'RESET_IDLE' }

/** 收纳前记住的业务态，展开后恢复（不含 docked）。 */
type ActiveSceneState = Exclude<LegacySceneState, 'docked'>

export type PetStateMachine = {
  getState: () => LegacySceneState
  dispatch: (event: PetEvent) => LegacySceneState
}

/** 创建遗留场景状态机（dock / JD / 情绪事件）。 */
export function createPetStateMachine(initial: LegacySceneState = 'idle'): PetStateMachine {
  let state: LegacySceneState = initial
  let beforeDock: ActiveSceneState = initial === 'docked' ? 'idle' : initial

  /** 返回当前遗留场景状态。 */
  function getState(): LegacySceneState {
    return state
  }

  /** 处理事件并返回转移后的场景状态。 */
  function dispatch(event: PetEvent): LegacySceneState {
    switch (event.type) {
      case 'DOCK':
        if (state !== 'docked') {
          beforeDock = state
          state = 'docked'
        }
        break
      case 'UNDOCK':
        if (state === 'docked') {
          state = beforeDock
        }
        break
      case 'VIEW_JD':
        if (state !== 'docked') state = 'viewing_jd'
        else beforeDock = 'viewing_jd'
        break
      case 'HIGH_MATCH':
        if (state !== 'docked') state = 'happy'
        else beforeDock = 'happy'
        break
      case 'COMFORT':
        if (state !== 'docked') state = 'comfort'
        else beforeDock = 'comfort'
        break
      case 'RESET_IDLE':
        if (state !== 'docked') state = 'idle'
        else beforeDock = 'idle'
        break
    }
    return state
  }

  return { getState, dispatch }
}
