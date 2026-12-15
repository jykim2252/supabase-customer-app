import { useEffect } from 'react'
import { NavLink, Outlet } from 'react-router'
import { useAuth } from '../context/useAuth'

/**
 * 상단 내비게이션 메뉴 항목 정의 (현재 URL을 활성 메뉴의 단일 기준으로 사용)
 */
const NAV_ITEMS = [
  { to: '/', label: '홈 (인증)', end: true },
  { to: '/customers', label: '고객 상세 조회', end: false },
  { to: '/products', label: '상품 상세 조회', end: false },
  { to: '/orders', label: '주문 상세 조회', end: false },
  { to: '/security', label: '보안 시험 (HEAD)', end: false },
]

/**
 * 애플리케이션 공통 헤더, 내비게이션, 단일 전역 로그아웃 버튼, 전역 인증 피드백 및
 * 페이지 콘텐츠(Outlet)를 렌더링하는 공통 레이아웃 컴포넌트.
 */
export function AppLayout() {
  const {
    isAuthenticated,
    currentUserEmail,
    isAuthLoading,
    wasLoggedOut,
    isAuthSubmitting,
    isSigningOut,
    isSessionUncertain,
    authFeedback,
    logout,
  } = useAuth()

  useEffect(() => {
    document.title = 'Supabase 인증·보안 시험 및 상세 데이터 조회 (V4.0)'
  }, [])

  const currentAuthBadge = isAuthLoading
    ? { className: 'status-badge status-badge--neutral', text: '세션 확인 중' }
    : isAuthenticated && isSessionUncertain
      ? {
          className: 'status-badge status-badge--warning',
          text: '인증 확인 필요',
        }
      : isAuthenticated
        ? { className: 'status-badge status-badge--success', text: '로그인됨' }
        : wasLoggedOut
          ? {
              className: 'status-badge status-badge--warning',
              text: '로그아웃 이후 (비로그인)',
            }
          : isSessionUncertain
            ? {
                className: 'status-badge status-badge--warning',
                text: '인증 확인 필요',
              }
            : {
                className: 'status-badge status-badge--neutral',
                text: '비로그인 상태',
              }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-copy">
          <span className="header-eyebrow">
            React + Supabase V4.0 · API Security &amp; Data Explorer
          </span>
          <h1 className="header-title">
            Supabase 보안 시험 및 상세 데이터 조회
          </h1>
          <p className="header-subtitle">
            기존 인증·RLS 보안 시험(V1.0)과 고객·상품·주문 상세 조회(V2.0)를
            독립 페이지 라우팅으로 제공합니다.
          </p>
        </div>

        <div className="header-status-box" aria-live="polite">
          <span className={currentAuthBadge.className}>
            <span className="status-dot" aria-hidden="true" />
            {currentAuthBadge.text}
          </span>
          <span className="header-user-email">
            {isAuthLoading
              ? '저장된 로그인 세션을 확인하고 있습니다...'
              : currentUserEmail ?? '로그인된 사용자 없음'}
          </span>
          <span className="header-status-note">
            새로고침 시 세션 자동 복원 · 상태 변경 실시간 감지
          </span>
          {!isAuthLoading && isAuthenticated && (
            <button
              type="button"
              className="btn btn--danger btn--header-logout"
              onClick={() => logout()}
              disabled={isSigningOut || isAuthSubmitting}
            >
              {isSigningOut ? '로그아웃 중...' : '로그아웃'}
            </button>
          )}
        </div>
      </header>

      <nav className="app-nav" aria-label="주요 페이지 메뉴">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              isActive ? 'nav-link nav-link--active' : 'nav-link'
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>

      {authFeedback && (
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

      <main className="page-content">
        <Outlet />
      </main>

      <footer className="app-footer">
        읽기 전용 보안 시험 및 상세 조회 프로그램 (V4.0) · 환경 변수, 비밀번호,
        인증 토큰은 화면 및 콘솔에 출력되지 않습니다.
      </footer>
    </div>
  )
}
