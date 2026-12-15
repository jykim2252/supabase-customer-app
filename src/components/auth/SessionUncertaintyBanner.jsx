import { useAuth } from '../../context/useAuth'

/**
 * 인증 불확실 상태(isSessionUncertain) 안내 및 복구 액션 UI를 렌더링하는 공통 배너 컴포넌트.
 * 인증 보호 해제 조건을 자체 재정의하지 않고 AuthProvider의 공개 인터페이스만 소비한다.
 *
 * @param {{
 *   variant: 'anonymous-recovery' | 'detail-locked',
 *   onResetLogout?: () => Promise<void> | void,
 * }} props
 */
export function SessionUncertaintyBanner({
  variant = 'detail-locked',
  onResetLogout,
}) {
  const {
    isSessionUncertain,
    isAuthBusy,
    isSigningOut,
    isAuthSubmitting,
    logout,
    reverifySession,
  } = useAuth()

  if (!isSessionUncertain) {
    return null
  }

  if (variant === 'anonymous-recovery') {
    const handleResetLogout = onResetLogout ?? (() => logout())

    return (
      <div className="signed-in-actions" role="status" aria-live="polite">
        <p className="panel-description">
          로컬 인증 상태 불일치가 감지되어 API 시험 및 조회가 일시
          제한되었습니다. 아래 버튼으로 로컬 세션을 초기화하거나 상태를 다시
          확인해 주세요.
        </p>
        <button
          type="button"
          className="btn btn--danger btn--full"
          onClick={handleResetLogout}
          disabled={isSigningOut || isAuthSubmitting}
        >
          세션 초기화 (로그아웃 재시도)
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--full"
          onClick={() => reverifySession()}
          disabled={isSigningOut || isAuthSubmitting}
        >
          세션 상태 다시 확인
        </button>
      </div>
    )
  }

  return (
    <div className="locked-notice-box" role="status" aria-live="polite">
      <span className="status-badge status-badge--warning">
        인증 상태 확인 필요
      </span>
      <strong>
        로컬 인증 상태를 확인할 수 없어 상세 데이터 조회를 일시 제한했습니다.
      </strong>
      <span>
        상단의 사용자 인증 영역에서 로그아웃을 다시 시도하거나 페이지를
        새로고침하여 세션을 다시 확인해 주세요.
      </span>
      <button
        type="button"
        className="btn btn--secondary"
        onClick={() => reverifySession()}
        disabled={isAuthBusy}
      >
        세션 상태 다시 확인
      </button>
    </div>
  )
}
