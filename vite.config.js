import { defineConfig } from 'vite'
import { execSync } from 'node:child_process'

// Which code a build was made from, shown at the bottom of Settings:
// the latest commit's short ID and date, plus when the build ran
function buildInfo() {
  const git = cmd => { try { return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' } }
  return {
    commit: git('git rev-parse --short HEAD') || 'unknown',
    commitDate: git('git log -1 --format=%cI') || '',
    builtAt: new Date().toISOString(),
  }
}

export default defineConfig({
  define: {
    __APP_BUILD__: JSON.stringify(buildInfo()),
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
  },
  build: {
    outDir: 'dist',
  },
})
