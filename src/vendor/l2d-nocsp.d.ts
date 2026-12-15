/** l2d 的最小类型声明，只覆盖桌宠用到的加载、待机动作和销毁。 */
export interface L2DLoadOptions {
  path: string
  position?: [x: number, y: number]
  scale?: number
  logLevel?: 'error' | 'warn' | 'info' | 'trace'
  volume?: number
}

export interface L2DInstance {
  load(options: L2DLoadOptions): Promise<void>
  playMotion(group: string, index?: number, priority?: number): void
  destroy(): void
}

export declare function init(canvasEl: HTMLCanvasElement): L2DInstance | null
