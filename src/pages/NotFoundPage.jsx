import { Link } from 'react-router'
import { useAuth } from '../context/useAuth'
import { SessionUncertaintyBanner } from '../components/auth/SessionUncertaintyBanner'

/**
 * 정의되지 않은 경로(*) 접근 시 표시하는 안내 페이지.
 * 임의 경로 원문, URL query, fragment 및 잠재적인 인증 토큰은 화면이나 콘솔에 노출하지 않는다.
 */
export function NotFoundPage() {
  const { isAuthenticated, isAuthLoading, isSessionUncertain } = useAuth()

  return (
    <section className="panel-card" aria-labelledby="not-found-title">
      <div className="locked-notice-box" role="status" aria-live="polite">
        <span className="status-badge status-badge--neutral">
          페이지를 찾을 수 없음 (404)
        </span>
        <h2 id="not-found-title" className="panel-title">
          요청한 페이지를 찾을 수 없습니다.
        </h2>
        <span>
          유효하지 않거나 지원하지 않는 주소입니다. 아래 링크를 통해 홈 또는
          보안 시험 페이지로 이동해 주세요.
        </span>
        <div className="inline-actions">
          <Link to="/" className="btn btn--primary">
            홈으로 이동
          </Link>
          <Link to="/security" className="btn btn--secondary">
            보안 시험으로 이동
          </Link>
        </div>
      </div>

      {!isAuthLoading && isSessionUncertain && (
        <SessionUncertaintyBanner
          variant={isAuthenticated ? 'detail-locked' : 'anonymous-recovery'}
        />
      )}
    </section>
  )
}
