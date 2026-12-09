import { reactive, readonly } from 'vue'

/**
 * 极简路由：工作台只有「概览」和 18 个模块台账，路径形如 /leveling。
 * 不用引入完整的 vue-router，首屏脚本因此少一个依赖；行为仍是 History API，
 * 地址栏、返回键与刷新后停在原页都保持正常。
 */

export type RouteState = {
  /** 当前地址的路径，去掉末尾斜杠；根路径为 '/' */
  path: string
  /** 当前台账模块键，概览页为空 */
  moduleKey: string
}

function normalize(path: string): string {
  const clean = path.replace(/\/+$/, '')
  return clean === '' ? '/' : clean
}

function currentState(): RouteState {
  const path = normalize(window.location.pathname)
  return { path, moduleKey: path === '/' ? '' : path.slice(1) }
}

const state = reactive<RouteState>(currentState())

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    state.path = currentState().path
    state.moduleKey = currentState().moduleKey
  })
}

export const route = readonly(state)

/** 跳转到模块台账或概览；同一地址不重复入栈 */
export function navigate(path: string): void {
  const next = normalize(path)
  if (next !== state.path) {
    window.history.pushState(null, '', next)
    state.path = next
    state.moduleKey = next === '/' ? '' : next.slice(1)
  }
}

/** 页面内的模块键是否有效由工作台自己校验；返回模块键给视图使用 */
export function currentModuleKey(): string {
  return state.moduleKey
}
