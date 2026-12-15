import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

/**
 * WEB-17 자동화 보안 시험 전용 Vitest 설정 (기존 vite.config.js와 독립)
 */
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{js,jsx}'],
    setupFiles: ['./tests/setupTests.js'],
    clearMocks: true,
    restoreMocks: true,
  },
})
