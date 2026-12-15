import ProductList from '../components/ProductList'
import { useDetailSessionGuard } from '../hooks/useDetailSessionGuard'

/**
 * 상품 상세 조회(/products) 보호 페이지.
 * 기존 useDetailSessionGuard 및 ProductList Props 계약을 무변경 재사용한다.
 */
export function ProductsPage() {
  const { detailResetKey, listGuardProps } = useDetailSessionGuard()

  return (
    <section className="panel-card" aria-labelledby="products-page-title">
      <div className="panel-header">
        <div className="panel-title-group">
          <h2 id="products-page-title" className="panel-title">
            상품 상세 조회
          </h2>
          <p className="panel-description">
            <code>products_practice</code> 테이블의 실제 레코드를 조회합니다.
            실제 접근 제어는 Supabase RLS 정책에 의해 적용됩니다.
          </p>
        </div>
        <span className="status-badge status-badge--success">
          로그인 세션 활성
        </span>
      </div>

      <div key={detailResetKey} className="detail-panels-wrapper">
        <ProductList
          sessionVersion={listGuardProps.sessionVersion}
          getCurrentSessionVersion={listGuardProps.getCurrentSessionVersion}
          disabled={listGuardProps.disabled}
        />
      </div>
    </section>
  )
}
