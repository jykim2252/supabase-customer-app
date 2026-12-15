import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { AuthContext } from './AuthContext'

/**
 * Supabase 인증 오류를 사용자 친화적인 한국어 메시지로 변환한다.
 * 비밀번호, 토큰, 환경 변수 등 민감 정보는 절대 포함하지 않는다.
 *
 * @param {unknown} error Supabase 또는 네트워크 오류 객체
 * @returns {string} 화면 표시용 한국어 오류 메시지
 */
function formatAuthError(error) {
  if (!error || typeof error !== 'object') {
    return '인증 요청 중 알 수 없는 오류가 발생했습니다.'
  }

  const message = typeof error.message === 'string' ? error.message : ''
  const lowerMessage = message.toLowerCase()
  const status = typeof error.status === 'number' ? error.status : null
  const code = typeof error.code === 'string' ? error.code : ''

  const normalizedCode = code.trim().toLowerCase()
  const errorName = typeof error.name === 'string' ? error.name : ''

  if (
    lowerMessage.includes('invalid login credentials') ||
    normalizedCode === 'invalid_credentials'
  ) {
    return '이메일 또는 비밀번호가 올바르지 않습니다.'
  }
  if (
    lowerMessage.includes('email not confirmed') ||
    normalizedCode === 'email_not_confirmed'
  ) {
    return '이메일 인증이 완료되지 않은 계정입니다.'
  }
  if (
    lowerMessage.includes('too many requests') ||
    status === 429 ||
    normalizedCode === 'over_request_rate_limit'
  ) {
    return '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.'
  }
  if (
    lowerMessage.includes('failed to fetch') ||
    lowerMessage.includes('network') ||
    lowerMessage.includes('load failed') ||
    errorName === 'AuthRetryableFetchError'
  ) {
    return '네트워크 연결 오류로 인증 서버에 접속하지 못했습니다.'
  }
  if (typeof status === 'number' && status >= 500) {
    return '인증 서버 처리 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.'
  }

  // RV-B-02: 알려지지 않은 error.message·error.code 원문은 화면과 콘솔 어디에도 노출하지 않음
  return '인증 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.'
}

/**
 * supabase.auth.getSession() 응답의 클라이언트 측 구조를 검증해
 * 정상 null 세션({ data: { session: null }, error: null })과 비정상/누락 응답을 구분한다.
 * 서버 측 인증 유효성이나 JWT 서명 검증은 수행하지 않으며 응답 스키마 안전성만 판정한다.
 *
 * @param {unknown} response supabase.auth.getSession() 반환값
 * @returns {{ ok: true, session: object | null } | { ok: false }} 검증 결과
 */
function parseSdkGetSessionResponse(response) {
  if (
    response === null ||
    typeof response !== 'object' ||
    Array.isArray(response)
  ) {
    return { ok: false }
  }

  if (response.error !== null && response.error !== undefined) {
    return { ok: false }
  }

  const { data } = response
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false }
  }

  if (!Object.prototype.hasOwnProperty.call(data, 'session')) {
    return { ok: false }
  }

  const { session } = data
  if (session === undefined) {
    return { ok: false }
  }

  if (session === null) {
    return { ok: true, session: null }
  }

  if (typeof session !== 'object' || Array.isArray(session)) {
    return { ok: false }
  }

  if (
    session.user === null ||
    typeof session.user !== 'object' ||
    Array.isArray(session.user) ||
    typeof session.user.id !== 'string' ||
    session.user.id.trim().length === 0
  ) {
    return { ok: false }
  }

  return { ok: true, session }
}

/**
 * SDK 저장 세션과 React Context 세션의 엄격한 일관성(안 1 / FC-BF-05)을 판정한다.
 *
 * @param {object | null} sdkSession supabase.auth.getSession()이 반환한 세션
 * @param {string | null} expectedUserId Context 기준 기대 사용자 ID
 * @param {string | null} expectedToken Context 기준 기대 액세스 토큰
 * @returns {'SDK_USER_MISMATCH' | 'SDK_TOKEN_MISMATCH' | null} 불일치 사유 코드 또는 일치 시 null
 */
function evaluateSdkSessionConsistency(
  sdkSession,
  expectedUserId,
  expectedToken,
) {
  const sdkUserId = sdkSession?.user?.id ?? null
  const sdkToken =
    typeof sdkSession?.access_token === 'string' &&
    sdkSession.access_token.trim().length > 0
      ? sdkSession.access_token
      : null
  const normalizedExpectedToken =
    typeof expectedToken === 'string' && expectedToken.trim().length > 0
      ? expectedToken
      : null

  const normalizedSdkSession =
    sdkSession === undefined ? null : sdkSession

  if (normalizedSdkSession === null && expectedUserId === null) {
    return null
  }
  if (normalizedSdkSession !== null && expectedUserId === null) {
    return 'SDK_USER_MISMATCH'
  }
  if (
    typeof normalizedSdkSession !== 'object' ||
    sdkUserId !== expectedUserId
  ) {
    return 'SDK_USER_MISMATCH'
  }
  if (
    sdkToken === null ||
    normalizedExpectedToken === null ||
    sdkToken !== normalizedExpectedToken
  ) {
    return 'SDK_TOKEN_MISMATCH'
  }
  return null
}

/**
 * 애플리케이션 전역 Supabase 인증 상태, 세션 동기화 및 비동기 경합 보호를 담당하는 Provider 컴포넌트.
 *
 * @param {{ children: import('react').ReactNode }} props
 */
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [isAuthLoading, setIsAuthLoading] = useState(true)
  const [wasLoggedOut, setWasLoggedOut] = useState(false)

  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [isSessionUncertain, setIsSessionUncertain] = useState(false)
  const [sessionUncertaintyReason, setSessionUncertaintyReason] = useState(null)
  const [authFeedback, setAuthFeedback] = useState(null)
  const [sessionVersion, setSessionVersion] = useState(0)

  // 컴포넌트 마운트 여부, 세션 변경 세대, 인증 상태 에포크, 직전 사용자/세션 및 로그인·로그아웃·재확인 작업 ID 동기 추적
  const isMountedRef = useRef(true)
  const effectGenerationRef = useRef(0)
  const sessionVersionRef = useRef(0)
  const currentUserIdRef = useRef(null)
  const currentSessionTokenRef = useRef(null)
  const authStateEpochRef = useRef(0)
  const hasPostInitAuthEventRef = useRef(false)
  const activeLogoutOpIdRef = useRef(0)
  const logoutInvalidatedOpIdRef = useRef(null)
  const staleLoginSucceededDuringLogoutOpIdRef = useRef(null)
  const hasSessionContaminationRiskRef = useRef(false)
  const sessionContaminationGenerationRef = useRef(0)
  const activeLoginOpIdRef = useRef(0)
  const pendingLoginContextRef = useRef(null)
  const supersededInFlightLoginsRef = useRef(new Map())
  const activeSdkReconcileOpIdRef = useRef(0)
  const isSigningOutRef = useRef(false)
  const isAuthSubmittingRef = useRef(false)
  const isAuthLoadingRef = useRef(true)
  const isSessionUncertainRef = useRef(false)
  const sessionUncertaintyReasonRef = useRef(null)
  const isCleanAnonymousRef = useRef(false)

  // CR-RT-04 / RV-RT-04: 세션 무효화 시 동기적으로 알림을 받을 외부 리스너(HEAD 시험, 향후 SecurityPage 등) 저장소
  const invalidationListenersRef = useRef(new Set())

  /**
   * 현재 활성화된 인증 세션 세대 번호를 동기적으로 반환한다.
   *
   * @returns {number} 현재 세션 세대 번호
   */
  const getCurrentSessionVersion = useCallback(
    () => sessionVersionRef.current,
    [],
  )

  /**
   * 초기 세션 확인, 로그인 제출 또는 로그아웃이 진행 중인지 동기 Ref 기준으로 반환한다.
   * RV-B-01: 인증 불확실 상태는 포함하지 않아 안전한 로그아웃 재시도·재인증을 차단하지 않는다.
   *
   * @returns {boolean} 인증 작업 진행 중 여부
   */
  const isAuthBusyNow = useCallback(
    () =>
      isAuthLoadingRef.current ||
      isAuthSubmittingRef.current ||
      isSigningOutRef.current,
    [],
  )

  /**
   * 현재 인증 불확실 또는 SDK 재확인 대기 상태인지 동기 Ref 기준으로 반환한다.
   * CR-C0D-01/02: 세션 오염 위험 이력이 활성인 동안에는 항상 true를 보장한다.
   *
   * @returns {boolean} 인증 불확실 상태 여부
   */
  const isSessionUncertainNow = useCallback(
    () =>
      isSessionUncertainRef.current || hasSessionContaminationRiskRef.current,
    [],
  )

  /**
   * 인증 불확실 사유 코드와 동기 Ref·React State를 원자적으로 갱신한다.
   * CR-C0D-02/03: 세션 오염 위험 이력이 활성인 동안에는 어떤 경로도 임의로 null 해제를 수행할 수 없다.
   *
   * @param {string | null} reason 불확실 사유 코드 또는 정상 해제 시 null
   */
  const setSessionUncertainty = useCallback((reason) => {
    if (reason === null && hasSessionContaminationRiskRef.current) {
      sessionUncertaintyReasonRef.current = 'STALE_LOGIN_DURING_LOGOUT'
      isSessionUncertainRef.current = true
      setIsSessionUncertain(true)
      setSessionUncertaintyReason('STALE_LOGIN_DURING_LOGOUT')
      setAuthFeedback((prev) => (prev?.type === 'success' ? null : prev))
      return
    }
    sessionUncertaintyReasonRef.current = reason
    const uncertain = reason !== null
    isSessionUncertainRef.current = uncertain
    setIsSessionUncertain(uncertain)
    setSessionUncertaintyReason(reason)
    if (uncertain) {
      setAuthFeedback((prev) => (prev?.type === 'success' ? null : prev))
    }
  }, [])

  /**
   * CR-C0D-01: 세션 오염 위험 이력을 동기적으로 설정하고 위험 세대를 증가시킨다.
   * Busy 해제 이전 및 후속 getSession 결과와 무관하게 접근 보호를 즉시 확보한다.
   *
   * @param {string} [reason='STALE_LOGIN_DURING_LOGOUT']
   */
  const markSessionContaminationRisk = useCallback(
    (reason = 'STALE_LOGIN_DURING_LOGOUT') => {
      hasSessionContaminationRiskRef.current = true
      sessionContaminationGenerationRef.current += 1
      if (!isSessionUncertainRef.current) {
        setSessionUncertainty(reason)
      }
    },
    [setSessionUncertainty],
  )

  /**
   * 진행 중이던 로그인 작업을 대체(superseded) 처리하고 제출 잠금을 즉시 해제한다.
   * 미정산 Promise가 뒤늦게 완료되거나 지연 SIGNED_IN을 발행할 수 있으므로
   * 비밀번호를 제외한 최소 식별 메타데이터만 supersededInFlightLoginsRef에 추적한다.
   */
  const cancelPendingLogin = useCallback(() => {
    const pending = pendingLoginContextRef.current
    if (pending !== null) {
      supersededInFlightLoginsRef.current.set(pending.opId, {
        requestedEmail: pending.requestedEmail,
        supersededAtEpoch: authStateEpochRef.current,
      })
      pendingLoginContextRef.current = null
      activeLoginOpIdRef.current += 1
    }
    if (isAuthSubmittingRef.current) {
      isAuthSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsAuthSubmitting(false)
      }
    }
  }, [])

  /**
   * 인증 무효화 시 동기 호출될 리스너를 등록하고 해제 함수를 반환한다.
   *
   * @param {(payload: { sessionVersion: number, showNotice: boolean, reason: string }) => void} listener
   * @returns {() => void} 리스너 해제 함수
   */
  const registerInvalidationListener = useCallback((listener) => {
    if (typeof listener !== 'function') {
      return () => {}
    }
    const listeners = invalidationListenersRef.current
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  /**
   * 인증 변경 또는 로그아웃 시작 시 세션 세대 동기 Ref를 먼저 무효화한 뒤,
   * 등록된 모든 동기 무효화 리스너에 예외 격리 상태로 통지한다.
   *
   * @param {{ showNotice?: boolean, reason?: string } | boolean} [options]
   */
  const invalidateSession = useCallback((options = {}) => {
    const showNotice =
      typeof options === 'boolean' ? options : Boolean(options?.showNotice)
    const reason =
      typeof options === 'object' && options !== null && options.reason
        ? options.reason
        : 'AUTH_CHANGE'

    // 1. 핵심 동기 Ref 및 React 상태를 리스너 호출 전에 먼저 무효화
    const nextSessionVersion = sessionVersionRef.current + 1
    sessionVersionRef.current = nextSessionVersion
    setSessionVersion(nextSessionVersion)

    // 2. 등록된 리스너 스냅샷을 순회하며 개별 예외가 다른 리스너 및 인증 보호 흐름을 중단하지 않도록 격리
    const payload = {
      sessionVersion: nextSessionVersion,
      showNotice,
      reason,
    }
    const listenersSnapshot = Array.from(invalidationListenersRef.current)
    for (const listener of listenersSnapshot) {
      try {
        listener(payload)
      } catch {
        // 민감정보 노출을 방지하기 위해 오류 상세를 콘솔에 출력하지 않고 다음 리스너로 계속 진행
      }
    }
  }, [])

  /**
   * CR-BF-02 / CR-BF-03 / CR-BF-08 / FC-BF-05 / FC-BF-08:
   * 인증 이벤트 콜백 외부에서 SDK 저장 세션과 Context 세션의 일관성을 검증한다.
   * 재확인 시작 시 동기 Ref 기반 요청 차단 및 선제 무효화를 먼저 적용한다.
   *
   * @param {{ explicit?: boolean }} [options]
   * @returns {Promise<{ ok: boolean, consistent: boolean, reason?: string }>}
   */
  const reconcileSdkSession = useCallback(
    async ({ explicit = false, allowContaminationClear = false } = {}) => {
      if (!isMountedRef.current || isSigningOutRef.current) {
        return { ok: false, consistent: false, reason: 'logout_active' }
      }
      if (explicit && isAuthBusyNow()) {
        return { ok: false, consistent: false, reason: 'busy' }
      }

      const reconcileOpId = activeSdkReconcileOpIdRef.current + 1
      activeSdkReconcileOpIdRef.current = reconcileOpId
      const startEffectGen = effectGenerationRef.current
      const startContaminationGen = sessionContaminationGenerationRef.current
      const prevReason = sessionUncertaintyReasonRef.current

      // CR-BF-02: getSession 대기 중 HEAD·상세 조회를 즉시 차단하기 위해 동기 Ref 선제 설정
      if (!explicit && prevReason === null) {
        setSessionUncertainty('SDK_RECONCILE_PENDING')
      } else if (explicit && prevReason === null) {
        setSessionUncertainty('SDK_RECONCILE_PENDING')
      }

      if (!explicit) {
        invalidateSession({ showNotice: true, reason: 'SDK_RECONCILE_START' })
      }

      const startEpoch = authStateEpochRef.current
      const startSessionVersion = sessionVersionRef.current
      const expectedUserId = currentUserIdRef.current
      const expectedToken = currentSessionTokenRef.current

      const isReconcileStillValid = () =>
        isMountedRef.current &&
        !isSigningOutRef.current &&
        effectGenerationRef.current === startEffectGen &&
        activeSdkReconcileOpIdRef.current === reconcileOpId &&
        authStateEpochRef.current === startEpoch &&
        sessionVersionRef.current === startSessionVersion &&
        sessionContaminationGenerationRef.current === startContaminationGen

      let sdkSession = null
      let recheckFailed = false
      try {
        const response = await supabase.auth.getSession()
        const parsedResponse = parseSdkGetSessionResponse(response)
        if (!parsedResponse.ok) {
          recheckFailed = true
        } else {
          sdkSession = parsedResponse.session
        }
      } catch {
        recheckFailed = true
      }

      // CR-BF-03 / CR-C0D-04: 대기 중 새로운 인증 이벤트·작업·오염 세대·언마운트가 발생했으면 구 재확인 결과 전면 폐기
      if (!isReconcileStillValid()) {
        return { ok: false, consistent: false, reason: 'superseded' }
      }

      // CR-BF-05 / FC-BF-07 / CR-C0B-04: 자동 재확인에서는 AMBIGUOUS_LATE_SIGNED_IN 또는
      // STALE_LOGIN_DURING_LOGOUT 사유를 임의 해제하지 않음
      if (
        !explicit &&
        !allowContaminationClear &&
        (prevReason === 'AMBIGUOUS_LATE_SIGNED_IN' ||
          prevReason === 'STALE_LOGIN_DURING_LOGOUT')
      ) {
        return {
          ok: false,
          consistent: false,
          reason: prevReason,
        }
      }

      if (recheckFailed) {
        setSessionUncertainty('SDK_RECHECK_FAILED')
        return { ok: false, consistent: false, reason: 'SDK_RECHECK_FAILED' }
      }

      const mismatchReason = evaluateSdkSessionConsistency(
        sdkSession,
        expectedUserId,
        expectedToken,
      )
      if (mismatchReason !== null) {
        setSessionUncertainty(mismatchReason)
        return { ok: false, consistent: false, reason: mismatchReason }
      }

      if (supersededInFlightLoginsRef.current.size > 0) {
        setSessionUncertainty('AMBIGUOUS_LATE_SIGNED_IN')
        return {
          ok: false,
          consistent: false,
          reason: 'AMBIGUOUS_LATE_SIGNED_IN',
        }
      }

      // CR-C0B-04 / CR-C0D-02 / CR-C0D-06: 세션 오염 위험 이력이 활성인 인증 세션은
      // 오류 사유 덮어쓰기(SDK_RECHECK_FAILED, SDK_USER_MISMATCH 등) 이후 SDK와 Context 값이
      // 일치하더라도 단순 재확인으로 해제하지 않고 안전 로그아웃을 요구한다.
      if (
        (prevReason === 'STALE_LOGIN_DURING_LOGOUT' ||
          hasSessionContaminationRiskRef.current) &&
        expectedUserId !== null
      ) {
        if (hasSessionContaminationRiskRef.current) {
          setSessionUncertainty('STALE_LOGIN_DURING_LOGOUT')
        }
        return {
          ok: false,
          consistent: false,
          reason: 'STALE_LOGIN_DURING_LOGOUT',
        }
      }

      // CR-C0D-05: 안전 로그아웃 또는 명시적 재확인으로 비인증 상태(Context null + SDK null + 미정산 0건)와
      // 최신 작업·오염 세대 유효성이 모두 확정된 경우에만 오염 위험 이력을 안전 해제한다.
      if (hasSessionContaminationRiskRef.current) {
        if (
          (allowContaminationClear || explicit) &&
          expectedUserId === null &&
          sdkSession === null
        ) {
          hasSessionContaminationRiskRef.current = false
        } else {
          setSessionUncertainty('STALE_LOGIN_DURING_LOGOUT')
          return {
            ok: false,
            consistent: false,
            reason: 'STALE_LOGIN_DURING_LOGOUT',
          }
        }
      }

      // 일관성 확정 시에만 안전하게 불확실 제한 해제
      if (
        explicit ||
        allowContaminationClear ||
        sessionUncertaintyReasonRef.current === 'SDK_RECONCILE_PENDING' ||
        sessionUncertaintyReasonRef.current === 'UNSETTLED_SUPERSEDED_LOGIN'
      ) {
        setSessionUncertainty(null)
        if (expectedUserId === null) {
          isCleanAnonymousRef.current = true
        }
      }
      return { ok: true, consistent: true }
    },
    [invalidateSession, isAuthBusyNow, setSessionUncertainty],
  )

  /**
   * 사용자가 명시적으로 현재 SDK 세션 일관성을 재검증해 불확실 상태에서 안전 복구한다.
   */
  const reverifySession = useCallback(
    () => reconcileSdkSession({ explicit: true }),
    [reconcileSdkSession],
  )

  useEffect(() => {
    let isEffectActive = true
    isMountedRef.current = true
    effectGenerationRef.current += 1

    const initializeSession = async () => {
      const initAuthEpoch = authStateEpochRef.current
      try {
        const { data, error } = await supabase.auth.getSession()
        // CR-01/CR-02: 이전 Effect(StrictMode), 언마운트 또는 선행 인증 이벤트 이후 도착한 지연 응답 차단
        if (
          !isEffectActive ||
          !isMountedRef.current ||
          authStateEpochRef.current !== initAuthEpoch
        ) {
          return
        }

        if (error) {
          setAuthFeedback({
            type: 'error',
            title: '세션 확인 실패',
            message: formatAuthError(error),
          })
          setSession(null)
          currentUserIdRef.current = null
          currentSessionTokenRef.current = null
          isCleanAnonymousRef.current = true
        } else {
          const initialSession = data.session ?? null
          setSession(initialSession)
          currentUserIdRef.current = initialSession?.user?.id ?? null
          currentSessionTokenRef.current = initialSession?.access_token ?? null
          isCleanAnonymousRef.current = initialSession === null
        }
      } catch (err) {
        if (
          !isEffectActive ||
          !isMountedRef.current ||
          authStateEpochRef.current !== initAuthEpoch
        ) {
          return
        }
        setAuthFeedback({
          type: 'error',
          title: '세션 확인 오류',
          message: formatAuthError(err),
        })
        setSession(null)
        currentUserIdRef.current = null
        currentSessionTokenRef.current = null
        isCleanAnonymousRef.current = true
      } finally {
        if (
          isEffectActive &&
          isMountedRef.current &&
          authStateEpochRef.current === initAuthEpoch
        ) {
          isAuthLoadingRef.current = false
          setIsAuthLoading(false)
        }
      }
    }

    initializeSession()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isEffectActive || !isMountedRef.current) {
        return
      }

      // FC-04: 후속 권위적 인증 전이가 이미 확정된 뒤 지연 도착한 INITIAL_SESSION은 최신 상태를 덮어쓰지 않음
      if (event === 'INITIAL_SESSION' && hasPostInitAuthEventRef.current) {
        isAuthLoadingRef.current = false
        setIsAuthLoading(false)
        return
      }

      const prevUserId = currentUserIdRef.current
      const prevSessionToken = currentSessionTokenRef.current
      const nextUserId = nextSession?.user?.id ?? null
      const nextSessionToken = nextSession?.access_token ?? null
      const nextUserEmail = (nextSession?.user?.email ?? '')
        .trim()
        .toLowerCase()
      const principalChanged = prevUserId !== nextUserId

      authStateEpochRef.current += 1
      if (event !== 'INITIAL_SESSION') {
        hasPostInitAuthEventRef.current = true
      }

      // FC-02 / CR-BF-01 / CR-BF-05: 단순 토큰 갱신(TOKEN_REFRESHED)이고 동일 사용자인 경우
      // 기존 조회 데이터·집계 및 기존 불확실 상태를 유지하며 최신 토큰만 추종한다.
      if (event === 'TOKEN_REFRESHED' && !principalChanged) {
        currentSessionTokenRef.current = nextSessionToken
        setSession(nextSession ?? null)
        isAuthLoadingRef.current = false
        setIsAuthLoading(false)

        const pending = pendingLoginContextRef.current
        if (
          pending !== null &&
          typeof pending.initialSignedInUserId === 'string' &&
          pending.initialSignedInUserId === nextUserId
        ) {
          pending.latestRefreshedToken = nextSessionToken
          pending.latestRefreshedEpoch = authStateEpochRef.current
        }
        return
      }

      // CR-BF-04 / FC-BF-02: 미정산 대체 로그인이 남아 있는 구간에서 SIGNED_IN 도착 시
      // SDK 인터페이스만으로 로컬 지연 이벤트와 외부 탭 이벤트를 구별할 수 없으므로
      // 콜백 내 SDK 호출 없이 즉시 보수적 요청 제한(AMBIGUOUS_LATE_SIGNED_IN)을 적용한다.
      if (
        event === 'SIGNED_IN' &&
        supersededInFlightLoginsRef.current.size > 0
      ) {
        const pending = pendingLoginContextRef.current
        const hasSameEmailSuperseded = Array.from(
          supersededInFlightLoginsRef.current.values(),
        ).some((entry) => entry.requestedEmail === nextUserEmail)

        activeSdkReconcileOpIdRef.current += 1
        isAuthLoadingRef.current = false
        setIsAuthLoading(false)

        if (pending !== null) {
          const isCandidateForNewLogin =
            nextUserId !== null &&
            nextUserEmail.length > 0 &&
            nextUserEmail === pending.requestedEmail &&
            !hasSameEmailSuperseded &&
            pending.initialSignedInUserId === null

          if (isCandidateForNewLogin) {
            pending.initialSignedInUserId = nextUserId
            pending.initialSignedInToken = nextSessionToken
            pending.initialSignedInEpoch = authStateEpochRef.current
            pending.latestRefreshedToken = nextSessionToken
            pending.latestRefreshedEpoch = authStateEpochRef.current
            currentUserIdRef.current = nextUserId
            currentSessionTokenRef.current = nextSessionToken
            setSession(nextSession ?? null)
            setWasLoggedOut(false)
            isCleanAnonymousRef.current = false
          } else {
            // FC-BF-02: 오래된 SIGNED_IN(A)가 신규 로그인 B를 취소하거나 A를 권위적 상태로 확정하지 않음
            pending.latestAllowedEpoch = authStateEpochRef.current
          }
        }

        setSessionUncertainty('AMBIGUOUS_LATE_SIGNED_IN')
        invalidateSession({
          showNotice: true,
          reason: 'AMBIGUOUS_LATE_SIGNED_IN',
        })
        setAuthFeedback({
          type: 'error',
          title: '인증 이벤트 경합 감지',
          message:
            '이전 로그인 요청과 후속 인증 이벤트가 겹쳐 데이터 조회 및 API 시험을 일시 제한했습니다. 로그아웃 후 다시 로그인하거나 세션 상태를 다시 확인해 주세요.',
        })
        return
      }

      if (event === 'SIGNED_OUT') {
        cancelPendingLogin()
        activeSdkReconcileOpIdRef.current += 1

        currentUserIdRef.current = null
        currentSessionTokenRef.current = null
        setSession(null)
        isAuthLoadingRef.current = false
        setIsAuthLoading(false)

        // CR-C0B-01 / CR-C0D-06 (RV-BF-06 / BF-14): 미정산 이전 로그인, 로그아웃 중 구 로그인 성공,
        // 또는 세션 오염 위험 이력이 남아 있으면 SIGNED_OUT 이벤트만으로 불확실 제한을 해제하지 않는다.
        const hasStaleSuccessDuringActiveLogout =
          isSigningOutRef.current &&
          staleLoginSucceededDuringLogoutOpIdRef.current ===
            activeLogoutOpIdRef.current
        const hasUnsettledSupersededLogin =
          supersededInFlightLoginsRef.current.size > 0
        const hasContaminationRiskOnSignOut =
          hasStaleSuccessDuringActiveLogout ||
          hasSessionContaminationRiskRef.current
        const hasUncertaintyRiskOnSignOut =
          hasContaminationRiskOnSignOut || hasUnsettledSupersededLogin

        if (hasUncertaintyRiskOnSignOut) {
          if (hasContaminationRiskOnSignOut) {
            setSessionUncertainty('STALE_LOGIN_DURING_LOGOUT')
          } else if (sessionUncertaintyReasonRef.current === null) {
            setSessionUncertainty('UNSETTLED_SUPERSEDED_LOGIN')
          }
        } else {
          setSessionUncertainty(null)
        }

        if (prevUserId !== null) {
          setWasLoggedOut(true)
        }

        // CR-04: 현재 앱 내 logout이 이미 선제 무효화했거나 이미 정리된 정상 비로그인 상태면 중복 무효화 생략
        const alreadyInvalidatedByActiveLogout =
          logoutInvalidatedOpIdRef.current !== null &&
          logoutInvalidatedOpIdRef.current === activeLogoutOpIdRef.current
        const alreadyCleanAnonymous =
          prevUserId === null && isCleanAnonymousRef.current

        isCleanAnonymousRef.current = !hasUncertaintyRiskOnSignOut
        if (
          !alreadyInvalidatedByActiveLogout &&
          (!alreadyCleanAnonymous || hasUncertaintyRiskOnSignOut)
        ) {
          const hadLoggedInUser = prevUserId !== null
          const preserveError = hasUncertaintyRiskOnSignOut

          activeLogoutOpIdRef.current += 1
          logoutInvalidatedOpIdRef.current = null
          isSigningOutRef.current = false
          setIsSigningOut(false)
          if (hadLoggedInUser && !preserveError) {
            setAuthFeedback(null)
          } else if (hadLoggedInUser && preserveError) {
            setAuthFeedback((prev) => (prev?.type === 'error' ? prev : null))
          } else if (!hadLoggedInUser && preserveError) {
            setAuthFeedback((prev) => (prev?.type === 'success' ? null : prev))
          }
          invalidateSession({ showNotice: true, reason: 'SIGNED_OUT' })
        }
        return
      }

      if (event === 'SIGNED_IN') {
        activeSdkReconcileOpIdRef.current += 1
        const pending = pendingLoginContextRef.current
        if (pending !== null) {
          const isInitialCandidate =
            nextUserId !== null &&
            nextUserEmail.length > 0 &&
            nextUserEmail === pending.requestedEmail &&
            pending.initialSignedInUserId === null

          if (isInitialCandidate) {
            // CR-BF-01: 최초 SIGNED_IN 식별 정보를 불변 필드에 기록 (이메일 단독 확정 금지)
            pending.initialSignedInUserId = nextUserId
            pending.initialSignedInToken = nextSessionToken
            pending.initialSignedInEpoch = authStateEpochRef.current
            pending.latestRefreshedToken = nextSessionToken
            pending.latestRefreshedEpoch = authStateEpochRef.current
          } else {
            // RV-B-03: 타 사용자 또는 상충하는 SIGNED_IN 도착 시 보류 중이던 구 로그인 즉시 대체·해제
            cancelPendingLogin()
          }
        }
      }

      // FC-02: 동일 사용자라도 로그아웃 대기 중이거나 세션 토큰이 변경된 신규 SIGNED_IN은 새 인증 작업으로 구분
      const isNewSessionForSameUser =
        event === 'SIGNED_IN' &&
        !principalChanged &&
        nextUserId !== null &&
        (isSigningOutRef.current ||
          (prevSessionToken !== null &&
            nextSessionToken !== null &&
            prevSessionToken !== nextSessionToken))

      currentUserIdRef.current = nextUserId
      currentSessionTokenRef.current = nextSessionToken
      setSession(nextSession ?? null)
      isAuthLoadingRef.current = false
      setIsAuthLoading(false)
      // CR-BF-05 / FC-BF-07: SIGNED_IN 등 이벤트 단독 수신만으로 기존 불확실 상태를 자동 해제하지 않음

      if (principalChanged || isNewSessionForSameUser) {
        // 새로운 인증 세션 확정 시 진행 중이던 이전 로그아웃 작업을 즉시 무효화해 새 세션 간섭 차단
        activeLogoutOpIdRef.current += 1
        logoutInvalidatedOpIdRef.current = null
        isSigningOutRef.current = false
        setIsSigningOut(false)

        if (nextUserId !== null) {
          setWasLoggedOut(false)
          isCleanAnonymousRef.current = false
        } else if (prevUserId !== null) {
          setWasLoggedOut(true)
          isCleanAnonymousRef.current = true
        }
        if (principalChanged) {
          const wasUncertainAtEvent = isSessionUncertainNow()
          setAuthFeedback((prev) =>
            wasUncertainAtEvent && prev?.type === 'error' ? prev : null,
          )
        }
        invalidateSession({ showNotice: true, reason: event })
      } else if (nextUserId !== null) {
        isCleanAnonymousRef.current = false
      }
    })

    return () => {
      // D-01: cleanup에서 sessionVersionRef를 단독 증가시키지 않고 isEffectActive·isMountedRef로 차단
      isEffectActive = false
      isMountedRef.current = false
      effectGenerationRef.current += 1
      activeSdkReconcileOpIdRef.current += 1
      cancelPendingLogin()
      subscription.unsubscribe()
    }
  }, [
    cancelPendingLogin,
    invalidateSession,
    isSessionUncertainNow,
    setSessionUncertainty,
  ])

  /**
   * FC-01 / FC-03: 로그아웃 요청 실패 또는 예외 발생 시 로컬 세션을 재확인해
   * 실제 최신 로컬 인증 상태와 화면 상태의 일관성을 유지한다.
   * (onAuthStateChange 콜백 외부에서만 호출하며, 로컬 세션 확인 결과로 한정한다.)
   *
   * @param {number} logoutOpId 현재 로그아웃 작업 고유 ID
   * @param {string | null} logoutStartUserId 로그아웃 시작 시점의 사용자 ID
   * @param {unknown} failureError signOut 실패 오류 객체
   * @param {string} failureTitle 실패 안내 제목
   */
  const reconcileSessionAfterLogoutFailure = useCallback(
    async (logoutOpId, logoutStartUserId, failureError, failureTitle) => {
      const recheckEpoch = authStateEpochRef.current
      const recheckEffectGen = effectGenerationRef.current
      const recheckSessionVersion = sessionVersionRef.current
      let recheckSession = null
      let recheckFailed = false

      try {
        const response = await supabase.auth.getSession()
        const parsedResponse = parseSdkGetSessionResponse(response)
        if (!parsedResponse.ok) {
          recheckFailed = true
        } else {
          recheckSession = parsedResponse.session
          if (
            recheckSession !== null &&
            (typeof recheckSession.access_token !== 'string' ||
              recheckSession.access_token.trim().length === 0)
          ) {
            recheckFailed = true
            recheckSession = null
          }
        }
      } catch {
        recheckFailed = true
      }

      if (
        !isMountedRef.current ||
        effectGenerationRef.current !== recheckEffectGen ||
        activeLogoutOpIdRef.current !== logoutOpId
      ) {
        return
      }

      // FC-03 / CR-C0B-06: 재확인 도중 새로운 인증 이벤트나 세션 세대 변경이 이미 반영된 경우
      // 오래된 getSession 결과로 최신 인증 상태를 덮어쓰지 않는다.
      if (
        authStateEpochRef.current !== recheckEpoch ||
        sessionVersionRef.current !== recheckSessionVersion
      ) {
        if (currentUserIdRef.current === logoutStartUserId) {
          setAuthFeedback({
            type: 'error',
            title: failureTitle,
            message: formatAuthError(failureError),
          })
        }
        return
      }

      // 상황 4: 로컬 세션 재확인 실패 또는 예외 → 인증 상태 불확실 시 보호 대상 상세 조회·HEAD 요청 일시 제한
      if (recheckFailed) {
        setSessionUncertainty('LOGOUT_RECHECK_FAILED')
        setAuthFeedback({
          type: 'error',
          title: failureTitle,
          message: `${formatAuthError(failureError)} 로컬 세션 상태도 확인하지 못해 상세 조회를 일시 제한했습니다. 로그아웃을 다시 시도하거나 페이지를 새로고침해 주세요.`,
        })
        return
      }

      // CR-C0B-02 / CR-C0B-03 / CR-C0B-04 / CR-C0D-02 (RV-BF-07 / RV-C0B-09):
      // 미정산 이전 로그인, 로그아웃 중 구 로그인 성공 기록, 영속적 세션 오염 위험 이력,
      // 또는 기존 AMBIGUOUS_LATE_SIGNED_IN이 존재하는 경우 로그아웃 실패 복구 결과만으로
      // 불확실 제한을 해제하거나 오염 가능 세션을 오채택하지 않는다.
      const hasStaleLoginDuringLogout =
        staleLoginSucceededDuringLogoutOpIdRef.current === logoutOpId
      const hasContaminationRisk =
        hasStaleLoginDuringLogout || hasSessionContaminationRiskRef.current
      const hasUnsettledSupersededLogin =
        supersededInFlightLoginsRef.current.size > 0
      const hadAmbiguousUncertainty =
        sessionUncertaintyReasonRef.current === 'AMBIGUOUS_LATE_SIGNED_IN' ||
        sessionUncertaintyReasonRef.current === 'STALE_LOGIN_DURING_LOGOUT'
      const mustPreserveUncertainty =
        hasContaminationRisk ||
        hasUnsettledSupersededLogin ||
        hadAmbiguousUncertainty

      const applyPreservedUncertainty = () => {
        if (hasContaminationRisk) {
          setSessionUncertainty('STALE_LOGIN_DURING_LOGOUT')
        } else if (sessionUncertaintyReasonRef.current === null) {
          setSessionUncertainty('UNSETTLED_SUPERSEDED_LOGIN')
        }
      }

      const recheckUserId = recheckSession?.user?.id ?? null

      // 상황 3: 로컬 세션이 이미 없는 비로그인 상태
      if (recheckUserId === null) {
        authStateEpochRef.current += 1
        hasPostInitAuthEventRef.current = true
        currentUserIdRef.current = null
        currentSessionTokenRef.current = null
        setSession(null)
        setWasLoggedOut(true)

        if (mustPreserveUncertainty) {
          applyPreservedUncertainty()
          isCleanAnonymousRef.current = false
          setAuthFeedback({
            type: 'error',
            title: failureTitle,
            message: `${formatAuthError(failureError)} 로컬 세션은 비어 있으나 이전 로그인 경합이 남아 있어 API 시험 및 조회를 일시 제한했습니다. 로그아웃 재시도 또는 세션 상태 다시 확인을 진행해 주세요.`,
          })
          return
        }

        setSessionUncertainty(null)
        isCleanAnonymousRef.current = true
        setAuthFeedback({
          type: 'info',
          title: '로컬 세션 종료 확인',
          message:
            '로그아웃 요청 중 오류가 발생했으나 로컬 세션이 종료된 것으로 확인되어 비로그인 상태로 전환했습니다.',
        })
        return
      }

      // 상황 2: 다른 사용자로 변경된 로컬 인증 세션 확인
      if (recheckUserId !== logoutStartUserId) {
        if (mustPreserveUncertainty) {
          // CR-C0B-04 (BF-15B): 로그아웃 중 구 로그인 성공 또는 경합으로 오염되었을 수 있는
          // 다른 사용자 세션을 정상 인증 상태로 오채택하지 않고 격리·차단 상태를 유지한다.
          applyPreservedUncertainty()
          invalidateSession({
            showNotice: true,
            reason: 'LOGOUT_RECONCILE_UNCERTAIN',
          })
          setAuthFeedback({
            type: 'error',
            title: failureTitle,
            message: `${formatAuthError(failureError)} 로그아웃 처리 중 이전 로그인 경합으로 세션 불일치가 감지되어 상세 조회 및 API 시험을 일시 제한했습니다. 로그아웃을 다시 시도해 세션을 정리해 주세요.`,
          })
          return
        }

        authStateEpochRef.current += 1
        hasPostInitAuthEventRef.current = true
        currentUserIdRef.current = recheckUserId
        currentSessionTokenRef.current = recheckSession?.access_token ?? null
        setSession(recheckSession)
        setWasLoggedOut(false)
        setSessionUncertainty(null)
        isCleanAnonymousRef.current = false
        invalidateSession({
          showNotice: true,
          reason: 'LOGOUT_RECONCILE_USER_CHANGED',
        })
        setAuthFeedback({
          type: 'info',
          title: '인증 계정 변경 확인',
          message:
            '로그아웃 처리 중 다른 계정의 로컬 세션이 확인되어 최신 인증 상태로 전환했습니다.',
        })
        return
      }

      // 상황 1: 기존 사용자와 동일한 로컬 인증 세션 유지
      if (mustPreserveUncertainty) {
        // CR-C0B-02 (BF-15A1): 미정산 이전 로그인 또는 오염 가능성이 남아 있는 동안
        // 기존 사용자 세션의 정상 접근을 조기 허용하지 않고 불확실 제한을 유지한다.
        applyPreservedUncertainty()
        setAuthFeedback({
          type: 'error',
          title: failureTitle,
          message: `${formatAuthError(failureError)} 이전 로그인 요청 경합이 해소되지 않아 상세 조회 및 API 시험 제한을 유지합니다. 로그아웃을 다시 시도하거나 세션 상태를 다시 확인해 주세요.`,
        })
        return
      }

      currentSessionTokenRef.current = recheckSession?.access_token ?? null
      setSession(recheckSession)
      setSessionUncertainty(null)
      setAuthFeedback({
        type: 'error',
        title: failureTitle,
        message: formatAuthError(failureError),
      })
    },
    [invalidateSession, setSessionUncertainty],
  )

  /**
   * 이메일 및 비밀번호 로그인 요청을 처리한다.
   * RV-B-03 / CR-BF-01~06: Operation ID, Effect Generation, 최초 SIGNED_IN 식별과
   * 최신 갱신 토큰 분리, SDK-Context 일관성 재확인으로 지연 응답 경합을 차단한다.
   *
   * @param {string} rawEmail 사용자 입력 이메일
   * @param {string} rawPassword 사용자 입력 비밀번호
   * @returns {Promise<{ ok: boolean, attempted: boolean, superseded?: boolean, reason?: string }>}
   */
  const login = useCallback(
    async (rawEmail, rawPassword) => {
      if (
        isAuthSubmittingRef.current ||
        isSigningOutRef.current ||
        isAuthLoadingRef.current
      ) {
        return { ok: false, attempted: false, reason: 'busy' }
      }

      const trimmedEmail = typeof rawEmail === 'string' ? rawEmail.trim() : ''
      const currentPassword = typeof rawPassword === 'string' ? rawPassword : ''

      if (!trimmedEmail || !currentPassword) {
        setAuthFeedback({
          type: 'error',
          title: '입력 확인 필요',
          message: '이메일과 비밀번호를 모두 입력해 주세요.',
        })
        return { ok: false, attempted: false, reason: 'validation' }
      }

      const loginOpId = activeLoginOpIdRef.current + 1
      activeLoginOpIdRef.current = loginOpId
      activeSdkReconcileOpIdRef.current += 1
      const loginStartEpoch = authStateEpochRef.current
      const loginStartEffectGen = effectGenerationRef.current
      const normalizedRequestedEmail = trimmedEmail.toLowerCase()

      pendingLoginContextRef.current = {
        opId: loginOpId,
        startEpoch: loginStartEpoch,
        latestAllowedEpoch: loginStartEpoch,
        requestedEmail: normalizedRequestedEmail,
        initialSignedInUserId: null,
        initialSignedInToken: null,
        initialSignedInEpoch: null,
        latestRefreshedToken: null,
        latestRefreshedEpoch: null,
      }

      isAuthSubmittingRef.current = true
      setIsAuthSubmitting(true)
      setAuthFeedback(null)

      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password: currentPassword,
        })

        // 요청 Promise가 정산되었으므로 미정산 대체 로그인 목록에서 즉시 정리
        supersededInFlightLoginsRef.current.delete(loginOpId)

        const pending = pendingLoginContextRef.current
        const isCurrentPending =
          pending !== null && pending !== undefined && pending.opId === loginOpId
        const hasInitialSignedIn =
          isCurrentPending &&
          typeof pending.initialSignedInUserId === 'string' &&
          pending.initialSignedInUserId.length > 0

        const isBaseSuperseded =
          !isMountedRef.current ||
          effectGenerationRef.current !== loginStartEffectGen ||
          activeLoginOpIdRef.current !== loginOpId ||
          !isCurrentPending

        if (error) {
          const canApplyFailure =
            !isBaseSuperseded &&
            !hasInitialSignedIn &&
            authStateEpochRef.current === pending.latestAllowedEpoch

          if (!canApplyFailure) {
            return {
              ok: false,
              attempted: true,
              superseded: true,
              reason: 'superseded',
            }
          }
          setAuthFeedback({
            type: 'error',
            title: '로그인 실패',
            message: formatAuthError(error),
          })
          return {
            ok: false,
            attempted: true,
            superseded: false,
            reason: 'auth_error',
          }
        }

        const nextSession = data?.session ?? null
        const nextUserId = nextSession?.user?.id ?? data?.user?.id ?? null
        const nextSessionToken = nextSession?.access_token ?? null
        const nextUserEmail = data?.user?.email ?? trimmedEmail

        let isValidCompletion = false
        if (!isBaseSuperseded) {
          if (hasInitialSignedIn) {
            const matchesInitialUser =
              nextUserId === pending.initialSignedInUserId
            const matchesInitialToken =
              pending.initialSignedInToken === null ||
              nextSessionToken === null ||
              nextSessionToken === pending.initialSignedInToken
            const noConflictAfterMatch =
              authStateEpochRef.current === pending.latestRefreshedEpoch
            isValidCompletion =
              matchesInitialUser && matchesInitialToken && noConflictAfterMatch
          } else {
            isValidCompletion =
              authStateEpochRef.current === pending.latestAllowedEpoch
          }
        }

        if (!isValidCompletion) {
          // 오래된 로그인 성공 응답이 SDK 저장소에 세션을 남겼을 가능성에 대비해 보호 처리
          // CR-C0D-01: 로그아웃 진행 중 구 로그인 성공 시 Busy 해제 전 동기적으로 오염 위험 이력 확보
          if (nextSession !== null && isMountedRef.current) {
            if (isSigningOutRef.current) {
              staleLoginSucceededDuringLogoutOpIdRef.current =
                activeLogoutOpIdRef.current
              markSessionContaminationRisk('STALE_LOGIN_DURING_LOGOUT')
            } else {
              await reconcileSdkSession({ explicit: false })
            }
          }
          return {
            ok: false,
            attempted: true,
            superseded: true,
            reason: 'superseded',
          }
        }

        const prevUserId = currentUserIdRef.current
        const prevSessionToken = currentSessionTokenRef.current
        const hasNewerRefreshedToken =
          hasInitialSignedIn &&
          pending.latestRefreshedToken !== null &&
          nextSessionToken !== null &&
          pending.latestRefreshedToken !== nextSessionToken

        activeLogoutOpIdRef.current += 1
        logoutInvalidatedOpIdRef.current = null
        isSigningOutRef.current = false
        setIsSigningOut(false)
        hasPostInitAuthEventRef.current = true
        setWasLoggedOut(false)
        isCleanAnonymousRef.current = false

        if (!hasNewerRefreshedToken) {
          authStateEpochRef.current += 1
          currentUserIdRef.current = nextUserId
          currentSessionTokenRef.current = nextSessionToken
          setSession(nextSession)

          if (
            prevUserId !== nextUserId ||
            (prevSessionToken !== null &&
              nextSessionToken !== null &&
              prevSessionToken !== nextSessionToken)
          ) {
            invalidateSession({ showNotice: true, reason: 'LOGIN' })
          }
        }

        // FC-BF-07 / CR-C0D-06: 미정산 구 로그인, AMBIGUOUS_LATE_SIGNED_IN, 또는
        // 세션 오염 위험 이력이 활성인 경우 단순 로그인 성공만으로 불확실 상태를 해제하지 않는다.
        if (
          supersededInFlightLoginsRef.current.size === 0 &&
          !hasSessionContaminationRiskRef.current &&
          sessionUncertaintyReasonRef.current !== 'AMBIGUOUS_LATE_SIGNED_IN'
        ) {
          setSessionUncertainty(null)
        }

        if (!isSessionUncertainNow()) {
          setAuthFeedback({
            type: 'success',
            title: '로그인 성공',
            message: `${nextUserEmail} 계정으로 로그인되었습니다. API 연결 시험을 실행해 권한을 검증하세요.`,
          })
        }
        return { ok: true, attempted: true, superseded: false }
      } catch (err) {
        supersededInFlightLoginsRef.current.delete(loginOpId)
        const pending = pendingLoginContextRef.current
        const isCurrentPending =
          pending !== null && pending !== undefined && pending.opId === loginOpId
        const hasInitialSignedIn =
          isCurrentPending &&
          typeof pending.initialSignedInUserId === 'string' &&
          pending.initialSignedInUserId.length > 0

        const canApplyException =
          isMountedRef.current &&
          effectGenerationRef.current === loginStartEffectGen &&
          activeLoginOpIdRef.current === loginOpId &&
          isCurrentPending &&
          !hasInitialSignedIn &&
          authStateEpochRef.current === pending.latestAllowedEpoch

        if (!canApplyException) {
          return {
            ok: false,
            attempted: true,
            superseded: true,
            reason: 'superseded',
          }
        }
        setAuthFeedback({
          type: 'error',
          title: '로그인 오류',
          message: formatAuthError(err),
        })
        return {
          ok: false,
          attempted: true,
          superseded: false,
          reason: 'exception',
        }
      } finally {
        supersededInFlightLoginsRef.current.delete(loginOpId)
        if (activeLoginOpIdRef.current === loginOpId) {
          isAuthSubmittingRef.current = false
          if (pendingLoginContextRef.current?.opId === loginOpId) {
            pendingLoginContextRef.current = null
          }
          if (isMountedRef.current) {
            setIsAuthSubmitting(false)
          }
        }
      }
    },
    [
      invalidateSession,
      isSessionUncertainNow,
      markSessionContaminationRisk,
      reconcileSdkSession,
      setSessionUncertainty,
    ],
  )

  /**
   * 로그아웃 요청을 처리한다.
   * D-02: 로그아웃 시작 시점에 진행 중 요청 및 표시 데이터를 즉시 무효화한다.
   * D-04 / FC-05 / FC-BF-04: 작업 ID·동기 가드로 중복·간섭을 차단하고,
   * 로그아웃 중 오래된 로그인 성공이 끼어든 경우 사후 SDK 세션 일관성을 검증한다.
   *
   * @returns {Promise<{ ok: boolean, skipped?: boolean, reason?: string }>}
   */
  const logout = useCallback(async () => {
    if (
      isSigningOutRef.current ||
      isAuthSubmittingRef.current ||
      isAuthLoadingRef.current
    ) {
      return { ok: false, skipped: true, reason: 'busy' }
    }

    cancelPendingLogin()
    activeSdkReconcileOpIdRef.current += 1

    const logoutOpId = activeLogoutOpIdRef.current + 1
    activeLogoutOpIdRef.current = logoutOpId
    const logoutStartUserId = currentUserIdRef.current
    logoutInvalidatedOpIdRef.current = logoutOpId
    staleLoginSucceededDuringLogoutOpIdRef.current = null
    isSigningOutRef.current = true

    setIsSigningOut(true)
    setAuthFeedback(null)
    invalidateSession({ showNotice: true, reason: 'LOGOUT_START' })

    let needsPostLogoutSdkRecheck = false

    try {
      const { error } = await supabase.auth.signOut()

      if (!isMountedRef.current || activeLogoutOpIdRef.current !== logoutOpId) {
        return { ok: false, reason: 'superseded' }
      }

      if (error) {
        // 대기 중 외부 SIGNED_OUT 등으로 이미 비로그인/타 계정 전환된 경우 구 세션 복원 및 오류 오표시 방지
        if (currentUserIdRef.current !== logoutStartUserId) {
          return { ok: false, reason: 'user_changed' }
        }
        await reconcileSessionAfterLogoutFailure(
          logoutOpId,
          logoutStartUserId,
          error,
          '로그아웃 실패',
        )
        return { ok: false, reason: 'signout_error' }
      }

      authStateEpochRef.current += 1
      hasPostInitAuthEventRef.current = true
      currentUserIdRef.current = null
      currentSessionTokenRef.current = null
      setSession(null)
      setWasLoggedOut(true)
      needsPostLogoutSdkRecheck =
        staleLoginSucceededDuringLogoutOpIdRef.current === logoutOpId ||
        supersededInFlightLoginsRef.current.size > 0 ||
        hasSessionContaminationRiskRef.current

      isCleanAnonymousRef.current = !needsPostLogoutSdkRecheck

      if (needsPostLogoutSdkRecheck) {
        setSessionUncertainty('SDK_RECONCILE_PENDING')
      } else {
        setSessionUncertainty(null)
      }
      setAuthFeedback({
        type: 'info',
        title: '로그아웃 완료',
        message:
          '로그아웃이 완료되었습니다. 비로그인 상태에서 API 연결 시험을 실행해 접근 차단을 확인하세요.',
      })
      return { ok: true }
    } catch (err) {
      if (!isMountedRef.current || activeLogoutOpIdRef.current !== logoutOpId) {
        return { ok: false, reason: 'superseded' }
      }
      if (currentUserIdRef.current !== logoutStartUserId) {
        return { ok: false, reason: 'user_changed' }
      }
      await reconcileSessionAfterLogoutFailure(
        logoutOpId,
        logoutStartUserId,
        err,
        '로그아웃 오류',
      )
      return { ok: false, reason: 'exception' }
    } finally {
      // FC-05: 현재 활성 로그아웃 작업 자신에 대해서만 상태 정리 수행
      if (activeLogoutOpIdRef.current === logoutOpId) {
        isSigningOutRef.current = false
        if (logoutInvalidatedOpIdRef.current === logoutOpId) {
          logoutInvalidatedOpIdRef.current = null
        }
        if (staleLoginSucceededDuringLogoutOpIdRef.current === logoutOpId) {
          staleLoginSucceededDuringLogoutOpIdRef.current = null
        }
        if (isMountedRef.current) {
          setIsSigningOut(false)
        }
        if (needsPostLogoutSdkRecheck && isMountedRef.current) {
          await reconcileSdkSession({
            explicit: false,
            allowContaminationClear: true,
          })
        } else if (
          hasSessionContaminationRiskRef.current &&
          !isSessionUncertainRef.current &&
          isMountedRef.current
        ) {
          setSessionUncertainty('STALE_LOGIN_DURING_LOGOUT')
        }
      }
    }
  }, [
    cancelPendingLogin,
    invalidateSession,
    reconcileSdkSession,
    reconcileSessionAfterLogoutFailure,
    setSessionUncertainty,
  ])

  const user = session?.user ?? null
  const isAuthenticated = Boolean(user)
  const currentUserEmail = user?.email ?? null
  const isAuthBusy = isAuthLoading || isAuthSubmitting || isSigningOut

  const contextValue = useMemo(
    () => ({
      session,
      user,
      isAuthenticated,
      currentUserEmail,
      isAuthLoading,
      wasLoggedOut,
      isAuthSubmitting,
      isSigningOut,
      isAuthBusy,
      isSessionUncertain,
      sessionUncertaintyReason,
      authFeedback,
      sessionVersion,
      getCurrentSessionVersion,
      isAuthBusyNow,
      isSessionUncertainNow,
      login,
      logout,
      reverifySession,
      registerInvalidationListener,
    }),
    [
      session,
      user,
      isAuthenticated,
      currentUserEmail,
      isAuthLoading,
      wasLoggedOut,
      isAuthSubmitting,
      isSigningOut,
      isAuthBusy,
      isSessionUncertain,
      sessionUncertaintyReason,
      authFeedback,
      sessionVersion,
      getCurrentSessionVersion,
      isAuthBusyNow,
      isSessionUncertainNow,
      login,
      logout,
      reverifySession,
      registerInvalidationListener,
    ],
  )

  return (
    <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>
  )
}
