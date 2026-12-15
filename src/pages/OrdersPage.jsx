import OrderList from '../components/OrderList'
import { useDetailSessionGuard } from '../hooks/useDetailSessionGuard'

/**
 * 주문 상세 조회(/orders) 보호 페이지.
 * 기존 useDetailSessionGuard 및 OrderList Props 계약을 무변경 재사용한다.
 */
export function OrdersPage() {
  const { detailResetKey, listGuardProps } = useDetailSessionGuard()

  return (
    <section className="panel-card" aria-labelledby="orders-page-title">
      <div className="panel-header">
        <div className="panel-title-group">
          <h2 id="orders-page-title" className="panel-title">
            주문 상세 조회
          </h2>
          <p className="panel-description">
            <code>orders_practice</code> 테이블과 고객·상품 관계형 주문 집계
            데이터를 조회합니다. 실제 접근 제어는 Supabase RLS 정책에 의해
            적용됩니다.
          </p>
        </div>
        <span className="status-badge status-badge--success">
          로그인 세션 활성
        </span>
      </div>

      <div key={detailResetKey} className="detail-panels-wrapper">
        <OrderList
          sessionVersion={listGuardProps.sessionVersion}
          getCurrentSessionVersion={listGuardProps.getCurrentSessionVersion}
          disabled={listGuardProps.disabled}
        />
      </div>
    </section>
  )
}
