import { Link, Outlet } from 'react-router'
import { useAuth } from '../context/useAuth'
import { SessionUncertaintyBanner } from '../components/auth/SessionUncertaintyBanner'

/**
 * 보호된 상세 데이터 조회 라우트(/customers, /products, /orders)에 대한
 * 5단계 클라이언트 측 인증 가드 컴포넌트.
 * 실제 데이터 접근 제어는 Supabase 서버의 RLS 및 GRANT 정책이 담당한다.
 *
 * 판정 우선순위:
 * 1. 초기 인증 확인 중(isAuthLoading) → 로딩 안내
 * 2. 인증 불확실(isSessionUncertain, session null 포함) → 복구 배너
 * 3. 인증 작업 진행 중(isAuthBusy) → 인증 상태면 Outlet 유지(동기 -1 가드 보존), 비인증이면 차단 안내
 * 4. 정상 비인증(!isAuthenticated) → URL 유지 + 인라인 차단 안내 및 홈 링크
 * 5. 정상 인증 → Outlet 렌더링
 */
export function ProtectedRoute() {
  const { isAuthenticated, isAuthLoading, isAuthBusy, isSessionUncertain } =
    useAuth()

  if (isAuthLoading) {
    return (
      <section className="panel-card">
        <div className="empty-result-box" role="status" aria-live="polite">
          <strong>로그인 세션을 확인하고 있습니다...</strong>
          <span>세션 확인이 완료되면 상세 조회 화면이 표시됩니다.</span>
        </div>
      </section>
    )
  }

  if (isSessionUncertain) {
    return (
      <section className="panel-card">
        <SessionUncertaintyBanner
          variant={isAuthenticated ? 'detail-locked' : 'anonymous-recovery'}
        />
      </section>
    )
  }

  if (isAuthBusy) {
    if (isAuthenticated) {
      return <Outlet />
    }
    return (
      <section className="panel-card">
        <div className="empty-result-box" role="status" aria-live="polite">
          <strong>인증 요청을 처리하고 있습니다...</strong>
          <span>인증이 완료되면 상세 조회 화면이 표시됩니다.</span>
        </div>
      </section>
    )
  }

  if (!isAuthenticated) {
    return (
      <section className="panel-card">
        <div className="locked-notice-box" role="status" aria-live="polite">
          <span className="status-badge status-badge--warning">
            비로그인 접근 제한
          </span>
          <strong>
            상세 데이터 조회 화면은 로그인 후 이용할 수 있습니다.
          </strong>
          <span>
            홈 화면의 사용자 인증 영역에서 로그인한 뒤 고객·상품·주문 상세
            데이터를 조회하세요. 비로그인 상태의 API 접근 차단 검증은 보안 시험
            페이지에서 바로 실행할 수 있습니다.
          </span>
          <div className="inline-actions">
            <Link to="/" className="btn btn--primary">
              홈(로그인)으로 이동
            </Link>
            <Link to="/security" className="btn btn--secondary">
              보안 시험으로 이동
            </Link>
          </div>
        </div>
      </section>
    )
  }

  return <Outlet />
}
