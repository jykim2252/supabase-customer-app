import { useCallback, useMemo } from 'react'
import { useAuth } from '../context/useAuth'

/**
 * 상세 데이터 조회(고객·상품·주문) 컴포넌트의 공통 세션 보호 상태와
 * 동기 Ref 기반 Session Version 가드를 제공하는 읽기 전용 Hook.
 * 인증 상태 변경이나 보호 해제는 수행하지 않고 AuthContext 공개 인터페이스만 소비한다.
 *
 * @returns {{
 *   guardStatus: 'loading' | 'unauthenticated' | 'uncertain' | 'busy' | 'ready',
 *   sessionVersion: number,
 *   getActiveDetailSessionVersion: () => number,
 *   isDetailDisabled: boolean,
 *   isDetailBlockedNow: () => boolean,
 *   canRenderDetails: boolean,
 *   detailResetKey: string,
 *   listGuardProps: {
 *     sessionVersion: number,
 *     getCurrentSessionVersion: () => number,
 *     disabled: boolean,
 *   },
 * }}
 */
export function useDetailSessionGuard() {
  const {
    session,
    isAuthenticated,
    isAuthLoading,
    isAuthBusy,
    isSessionUncertain,
    sessionVersion,
    getCurrentSessionVersion,
    isAuthBusyNow,
    isSessionUncertainNow,
  } = useAuth()

  /**
   * FC-BF-03: 인증 불확실 또는 인증 작업 진행 중에는 호출 시점 동기 Ref 기준으로
   * 동일 틱 상세 조회 요청과 지연 응답 반영을 즉시 차단한다.
   */
  const getActiveDetailSessionVersion = useCallback(
    () =>
      isSessionUncertainNow() || isAuthBusyNow()
        ? -1
        : getCurrentSessionVersion(),
    [getCurrentSessionVersion, isAuthBusyNow, isSessionUncertainNow],
  )

  /**
   * 호출 시점 동기 Ref 기준으로 상세 조회 차단 여부를 반환한다.
   */
  const isDetailBlockedNow = useCallback(
    () => isSessionUncertainNow() || isAuthBusyNow(),
    [isAuthBusyNow, isSessionUncertainNow],
  )

  const guardStatus = isAuthLoading
    ? 'loading'
    : !isAuthenticated
      ? 'unauthenticated'
      : isSessionUncertain
        ? 'uncertain'
        : isAuthBusy
          ? 'busy'
          : 'ready'

  const isDetailDisabled = isAuthBusy || isSessionUncertain
  const canRenderDetails =
    !isAuthLoading && isAuthenticated && !isSessionUncertain
  const detailResetKey = `${sessionVersion}-${session?.user?.id ?? 'anonymous'}`

  const listGuardProps = useMemo(
    () => ({
      sessionVersion,
      getCurrentSessionVersion: getActiveDetailSessionVersion,
      disabled: isDetailDisabled,
    }),
    [sessionVersion, getActiveDetailSessionVersion, isDetailDisabled],
  )

  return {
    guardStatus,
    sessionVersion,
    getActiveDetailSessionVersion,
    isDetailDisabled,
    isDetailBlockedNow,
    canRenderDetails,
    detailResetKey,
    listGuardProps,
  }
}
