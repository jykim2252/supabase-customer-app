import { Route, Routes } from 'react-router'
import { AppLayout } from '../layouts/AppLayout'
import { ProtectedRoute } from './ProtectedRoute'
import { HomePage } from '../pages/HomePage'
import { CustomersPage } from '../pages/CustomersPage'
import { ProductsPage } from '../pages/ProductsPage'
import { OrdersPage } from '../pages/OrdersPage'
import { SecurityPage } from '../pages/SecurityPage'
import { NotFoundPage } from '../pages/NotFoundPage'

/**
 * 애플리케이션 전체 6개 라우트(/, /customers, /products, /orders, /security, *)를
 * AppLayout 및 ProtectedRoute 계층으로 정의하는 라우팅 컴포넌트.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/security" element={<SecurityPage />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/orders" element={<OrdersPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
