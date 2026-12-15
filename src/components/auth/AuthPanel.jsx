import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../context/useAuth'
import { SessionUncertaintyBanner } from './SessionUncertaintyBanner'

/**
 * 이메일·비밀번호 로그인, 로그아웃, 인증 상태 요약 및 비인증 불확실 복구 UI를 담당하는 공통 인증 패널.
 * 기존 로그인 Submit/Edit/Toggle 순번 보호, Effect 세대 보호(panelEffectGenRef),
 * AppLayout 공통 로그아웃·외부 SIGNED_OUT 연계 안전 초기화 및 마운트 생명주기 가드를 유지하며,
 * 실제 인증 상태 전이 및 보호 해제 책임은 AuthProvider에 위임한다.
 *
 * @param {{ showLogoutButton?: boolean, showFeedback?: boolean }} [props]
 */
export function AuthPanel({
  showLogoutButton = true,
  showFeedback = true,
} = {}) {
  const {
    isAuthenticated,
    currentUserEmail,
    isAuthLoading,
    wasLoggedOut,
    isAuthSubmitting,
    isSigningOut,
    isAuthBusy,
    isSessionUncertain,
    authFeedback,
    sessionVersion,
    isAuthBusyNow,
    isSessionUncertainNow,
    login,
    logout,
    registerInvalidationListener,
  } = useAuth()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  // AuthPanel 마운트 상태, Effect 세대 및 로그인·로그아웃 입력 시퀀스 추적 (비밀번호 원문 미저장)
  const isPanelMountedRef = useRef(true)
  const panelEffectGenRef = useRef(0)
  const loginSubmitSeqRef = useRef(0)
  const passwordEditSeqRef = useRef(0)
  const showPasswordToggleSeqRef = useRef(0)
  const prevAuthenticatedRef = useRef(isAuthenticated)
  const logoutStartSnapshotRef = useRef(null)
  const pendingUnauthClearRef = useRef(null)

  useEffect(() => {
    isPanelMountedRef.current = true
    panelEffectGenRef.current += 1

    const unsubscribe = registerInvalidationListener(({ reason } = {}) => {
      if (reason === 'LOGOUT_START') {
        // AppLayout 공통 로그아웃 시작과 동일 틱에 편집·토글 순번 스냅샷을 동기 캡처
        logoutStartSnapshotRef.current = {
          editSeq: passwordEditSeqRef.current,
          toggleSeq: showPasswordToggleSeqRef.current,
        }
        pendingUnauthClearRef.current = null
      }
    })

    return () => {
      isPanelMountedRef.current = false
      panelEffectGenRef.current += 1
      loginSubmitSeqRef.current += 1
      logoutStartSnapshotRef.current = null
      pendingUnauthClearRef.current = null
      unsubscribe()
    }
  }, [registerInvalidationListener])

  useEffect(() => {
    const becameUnauthenticated =
      prevAuthenticatedRef.current && !isAuthenticated

    // 불확실 상태는 정상 로그아웃 완료로 해석하지 않고 보류 스냅샷을 즉시 폐기
    if (isSessionUncertain || isSessionUncertainNow()) {
      logoutStartSnapshotRef.current = null
      pendingUnauthClearRef.current = null
      prevAuthenticatedRef.current = isAuthenticated
      return
    }

    if (isSigningOut && logoutStartSnapshotRef.current === null) {
      logoutStartSnapshotRef.current = {
        editSeq: passwordEditSeqRef.current,
        toggleSeq: showPasswordToggleSeqRef.current,
      }
    }

    if (becameUnauthenticated) {
      pendingUnauthClearRef.current = logoutStartSnapshotRef.current ?? {
        editSeq: passwordEditSeqRef.current,
        toggleSeq: showPasswordToggleSeqRef.current,
      }
      logoutStartSnapshotRef.current = null
    }

    // 로그아웃 실패 또는 인증 상태 유지 시 이전 스냅샷을 즉시 폐기해 다음 작업 재사용 방지
    if (!isSigningOut && isAuthenticated) {
      logoutStartSnapshotRef.current = null
      pendingUnauthClearRef.current = null
    }

    if (
      pendingUnauthClearRef.current !== null &&
      !isAuthenticated &&
      !isAuthBusyNow() &&
      !isSessionUncertainNow()
    ) {
      const snapshot = pendingUnauthClearRef.current
      const capturedEffectGen = panelEffectGenRef.current
      pendingUnauthClearRef.current = null
      logoutStartSnapshotRef.current = null

      queueMicrotask(() => {
        if (
          !isPanelMountedRef.current ||
          panelEffectGenRef.current !== capturedEffectGen ||
          isAuthBusyNow() ||
          isSessionUncertainNow()
        ) {
          return
        }
        if (passwordEditSeqRef.current === snapshot.editSeq) {
          setPassword('')
        }
        if (showPasswordToggleSeqRef.current === snapshot.toggleSeq) {
          setShowPassword(false)
        }
      })
    }

    prevAuthenticatedRef.current = isAuthenticated
  }, [
    isAuthenticated,
    isSigningOut,
    isAuthBusy,
    isSessionUncertain,
    sessionVersion,
    isAuthBusyNow,
    isSessionUncertainNow,
  ])

  /**
   * 이메일 및 비밀번호 로그인 요청 처리
   * CR-BF-07 / FC-BF-06: 이전 로그인 완료가 신규 입력 비밀번호나 표시 상태를 덮어쓰지 않도록 보호한다.
   */
  const handleLogin = async (event) => {
    event.preventDefault()

    const startEffectGen = panelEffectGenRef.current
    const submitSeq = loginSubmitSeqRef.current + 1
    loginSubmitSeqRef.current = submitSeq
    const submitPasswordEditSeq = passwordEditSeqRef.current
    const submitShowToggleSeq = showPasswordToggleSeqRef.current

    const result = await login(email, password)
    if (
      result?.attempted &&
      !result?.superseded &&
      isPanelMountedRef.current &&
      panelEffectGenRef.current === startEffectGen &&
      loginSubmitSeqRef.current === submitSeq &&
      !isAuthBusyNow()
    ) {
      // 인증 요청 중 사용자가 비밀번호를 새로 수정·토글하지 않은 경우에만 안전 초기화
      if (passwordEditSeqRef.current === submitPasswordEditSeq) {
        setPassword('')
      }
      if (showPasswordToggleSeqRef.current === submitShowToggleSeq) {
        setShowPassword(false)
      }
    }
  }

  /**
   * 로그아웃 요청 처리
   */
  const handleLogout = async () => {
    const startEffectGen = panelEffectGenRef.current
    const logoutPasswordEditSeq = passwordEditSeqRef.current
    const logoutShowToggleSeq = showPasswordToggleSeqRef.current
    const result = await logout()
    if (
      result?.ok &&
      isPanelMountedRef.current &&
      panelEffectGenRef.current === startEffectGen &&
      !isAuthBusyNow() &&
      !isSessionUncertainNow()
    ) {
      if (passwordEditSeqRef.current === logoutPasswordEditSeq) {
        setPassword('')
      }
      if (showPasswordToggleSeqRef.current === logoutShowToggleSeq) {
        setShowPassword(false)
      }
    }
  }

  return (
    <section className="panel-card" aria-labelledby="auth-section-title">
      <div className="panel-header">
        <div className="panel-title-group">
          <h2 id="auth-section-title" className="panel-title">
            사용자 인증
          </h2>
          <p className="panel-description">
            이메일과 비밀번호로 로그인하거나 로그아웃하여 세션별 권한 차이를
            검증합니다.
          </p>
        </div>
      </div>

      <div className="auth-summary">
        <div className="summary-item">
          <span className="summary-label">현재 인증 상태</span>
          <span className="summary-value">
            {isAuthLoading
              ? '확인 중...'
              : isAuthenticated
                ? isSessionUncertain
                  ? '인증 확인 필요 (조회 제한)'
                  : '인증됨 (로그인 상태)'
                : wasLoggedOut
                  ? '비로그인 (로그아웃 완료)'
                  : '비로그인'}
          </span>
        </div>
        <div className="summary-item">
          <span className="summary-label">로그인 사용자 이메일</span>
          <span className="summary-value">{currentUserEmail ?? '없음'}</span>
        </div>
      </div>

      {showFeedback && authFeedback && (
        <div
          className={`feedback-banner feedback-banner--${authFeedback.type}`}
          role="status"
          aria-live="polite"
        >
          <div className="feedback-banner__header">
            <span className="feedback-banner__title">{authFeedback.title}</span>
          </div>
          <p className="feedback-banner__message">{authFeedback.message}</p>
        </div>
      )}

      {isAuthLoading ? (
        <div className="empty-result-box">
          <strong>로그인 세션을 확인하고 있습니다...</strong>
          <span>잠시만 기다려 주세요.</span>
        </div>
      ) : isAuthenticated ? (
        <div className="signed-in-actions">
          {isSessionUncertain ? (
            <SessionUncertaintyBanner variant="detail-locked" />
          ) : (
            <p className="panel-description">
              현재 로그인된 계정으로 API 연결 시험을 실행할 수 있습니다. 로그아웃
              시 이전 조회 결과는 자동으로 초기화됩니다.
            </p>
          )}
          {showLogoutButton && (
            <button
              type="button"
              className="btn btn--danger btn--full"
              onClick={handleLogout}
              disabled={isSigningOut || isAuthSubmitting}
            >
              {isSigningOut ? '로그아웃 중...' : '로그아웃'}
            </button>
          )}
        </div>
      ) : (
        <form className="auth-form" onSubmit={handleLogin} noValidate>
          <div className="form-field">
            <label className="form-label" htmlFor="login-email">
              이메일
            </label>
            <input
              id="login-email"
              type="email"
              className="text-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="example@domain.com"
              autoComplete="email"
              disabled={isAuthSubmitting}
              required
            />
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="login-password">
              비밀번호
            </label>
            <div className="password-input-row">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                className="text-input"
                value={password}
                onChange={(e) => {
                  passwordEditSeqRef.current += 1
                  setPassword(e.target.value)
                }}
                placeholder="비밀번호를 입력하세요"
                autoComplete="current-password"
                disabled={isAuthSubmitting}
                required
              />
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => {
                  showPasswordToggleSeqRef.current += 1
                  setShowPassword((prev) => !prev)
                }}
                disabled={isAuthSubmitting}
                aria-pressed={showPassword}
                aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 표시'}
              >
                {showPassword ? '숨기기' : '표시'}
              </button>
            </div>
            <span className="form-hint">
              인증 요청 완료 후 비밀번호 입력값은 보안을 위해 자동 초기화됩니다.
            </span>
          </div>

          <button
            type="submit"
            className="btn btn--primary btn--full"
            disabled={isAuthSubmitting}
          >
            {isAuthSubmitting ? '로그인 중...' : '로그인'}
          </button>

          {isSessionUncertain && (
            <SessionUncertaintyBanner
              variant="anonymous-recovery"
              onResetLogout={handleLogout}
            />
          )}
        </form>
      )}
    </section>
  )
}
