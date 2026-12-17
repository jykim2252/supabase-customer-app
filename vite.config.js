import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// Candidate configuration for Step 13-J2-D (NOT yet applied to deploy-data-explorer-v4)
export default defineConfig({
  base: '/supabase-customer-app/',
  plugins: [react()],
})
