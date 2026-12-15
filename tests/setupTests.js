import { afterEach, beforeEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

/**
 * 모의 시험 중 실제 원격 네트워크 요청 발생을 원천 차단하는 가드 함수
 */
function blockRealNetworkRequest(input) {
  const target = typeof input === 'string' ? input : String(input)
  throw new Error(
    `모의 시험 환경에서는 실제 네트워크 요청이 금지되어 있습니다: ${target}`,
  )
}

/**
 * 시험 간 현재 URL 및 Hash 잔류를 방지하기 위해 새 history 항목이나 지연 hashchange 없이
 * 루트 경로('/')로 초기화한다. (브라우저 전체 history 삭제가 아닌 현재 URL 상태 초기화)
 */
function resetTestLocationUrl() {
  if (typeof window !== 'undefined' && window.history?.replaceState) {
    window.history.replaceState(null, '', '/')
  }
}

beforeEach(() => {
  resetTestLocationUrl()
  vi.stubGlobal('fetch', vi.fn(blockRealNetworkRequest))
})

afterEach(() => {
  cleanup()
  resetTestLocationUrl()
  vi.unstubAllGlobals()
})
