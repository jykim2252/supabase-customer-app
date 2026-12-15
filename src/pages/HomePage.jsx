import { Link } from 'react-router'
import { AuthPanel } from '../components/auth/AuthPanel'
import { useAuth } from '../context/useAuth'

/**
 * 홈(/) 페이지: 사용자 인증 패널과 주요 기능 페이지 진입 안내를 제공한다.
 * 공통 로그아웃 버튼 및 전역 인증 피드백은 AppLayout에서 단일 렌더링하므로
 * AuthPanel의 showLogoutButton 및 showFeedback을 false로 전달해 중복을 방지한다.
 */
export function HomePage() {
  const { isAuthenticated, isAuthLoading, isSessionUncertain } = useAuth()

  const guideStatusBadge = isAuthLoading
    ? { className: 'status-badge status-badge--neutral', text: '세션 확인 중' }
    : isSessionUncertain
      ? {
          className: 'status-badge status-badge--warning',
          text: '세션 확인 필요',
        }
      : isAuthenticated
        ? {
            className: 'status-badge status-badge--success',
            text: '로그인 세션 활성',
          }
        : {
            className: 'status-badge status-badge--neutral',
            text: '로그인 필요',
          }

  return (
    <div className="main-grid">
      <AuthPanel showLogoutButton={false} showFeedback={false} />

      <section className="panel-card" aria-labelledby="home-guide-title">
        <div className="panel-header">
          <div className="panel-title-group">
            <h2 id="home-guide-title" className="panel-title">
              기능 페이지 안내
            </h2>
            <p className="panel-description">
              각 기능은 독립된 Hash 라우트 페이지로 분리되어 있으며, 실제 데이터
              접근 제어는 Supabase RLS 및 GRANT 정책으로 적용됩니다.
            </p>
          </div>
          <span className={guideStatusBadge.className}>
            {guideStatusBadge.text}
          </span>
        </div>

        <ul className="route-guide-list">
          <li className="route-guide-item">
            <div>
              <strong>보안 시험 (HEAD)</strong>
              <p className="panel-description">
                비로그인 및 인증 상태에서 3개 테이블의 HEAD 건수·차단 응답을
                검증합니다.
              </p>
            </div>
            <Link to="/security" className="btn btn--secondary">
              이동
            </Link>
          </li>
          <li className="route-guide-item">
            <div>
              <strong>고객 상세 조회</strong>
              <p className="panel-description">
                로그인 후 <code>customers_practice</code> 실제 레코드를
                조회합니다.
              </p>
            </div>
            <Link to="/customers" className="btn btn--secondary">
              이동
            </Link>
          </li>
          <li className="route-guide-item">
            <div>
              <strong>상품 상세 조회</strong>
              <p className="panel-description">
                로그인 후 <code>products_practice</code> 실제 레코드를
                조회합니다.
              </p>
            </div>
            <Link to="/products" className="btn btn--secondary">
              이동
            </Link>
          </li>
          <li className="route-guide-item">
            <div>
              <strong>주문 상세 조회</strong>
              <p className="panel-description">
                로그인 후 <code>orders_practice</code> 관계형 주문 목록과
                집계를 조회합니다.
              </p>
            </div>
            <Link to="/orders" className="btn btn--secondary">
              이동
            </Link>
          </li>
        </ul>
      </section>
    </div>
  )
}
