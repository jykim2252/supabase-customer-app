#!/usr/bin/env node
/**
 * Targeted-Refinement Deployment Artifact Security & Structure Validator (Step 13-J3-PRE-R2)
 * Future destination in deployment workspace:
 *   deploy-data-explorer-v4/scripts/validate-deploy-artifact.mjs
 *
 * Security & Fail-Closed Guarantees (RV-J2D-V-01/02 + RV-J3PRE-V-01/02/03 + RV-J3PRER-V-01):
 * - Zero external dependencies (Node.js built-in modules only).
 * - Minimum explicit file-type allowlist matching the approved V4.0 Vite Build:
 *     APPROVED_TEXT_EXTENSIONS = { .html, .js, .css, .svg }
 *     APPROVED_BINARY_EXTENSIONS = {} (empty; unapproved/unknown/extensionless files REJECTED)
 * - Inspects BOTH file names, directory names, AND file contents against prohibited env names
 *   and secret patterns at all depths without early termination.
 * - NEVER outputs raw filenames, relative paths, absolute paths, CLI arguments, matched secret
 *   substrings, source lines, environment values, or raw Node exception messages to stdout or stderr.
 *   Outputs ONLY fixed enum categories and sequential numeric target IDs.
 * - Constrained fail-closed Vite HTML asset reference validator:
 *     * <script src>                     -> approved .js file ONLY  (INVALID_JS_ASSET_EXTENSION)
 *     * <link rel="stylesheet" href>     -> approved .css file ONLY (INVALID_CSS_ASSET_EXTENSION)
 *     * <link rel="icon" href>           -> approved .svg file ONLY (INVALID_FAVICON_ASSET_EXTENSION)
 *     * <link rel="modulepreload" href>  -> approved .js file ONLY  (INVALID_MODULEPRELOAD_ASSET_EXTENSION)
 *   Also enforces basePath prefix, local non-symlink regular-file existence, non-empty assets/,
 *   and rejects external URLs, traversal, encoded traversal, and unprefixed root-relative paths.
 * - Exit codes: 0 = PASS, 2 = VIOLATION_BLOCKED, 3 = SCANNER_EXECUTION_ERROR.
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const EXIT_PASS = 0
const EXIT_VIOLATION = 2
const EXIT_SCANNER_ERROR = 3

const APPROVED_TEXT_EXTENSIONS = new Set(['.html', '.js', '.css', '.svg'])
const APPROVED_BINARY_EXTENSIONS = new Set()

const EXPECTED_ASSET_EXTENSION_BY_KIND = Object.freeze({
  JS: '.js',
  CSS: '.css',
  FAVICON: '.svg',
  MODULEPRELOAD: '.js',
})

const MISMATCH_CATEGORY_BY_KIND = Object.freeze({
  JS: 'INVALID_JS_ASSET_EXTENSION',
  CSS: 'INVALID_CSS_ASSET_EXTENSION',
  FAVICON: 'INVALID_FAVICON_ASSET_EXTENSION',
  MODULEPRELOAD: 'INVALID_MODULEPRELOAD_ASSET_EXTENSION',
})

const MISSING_CATEGORY_BY_KIND = Object.freeze({
  JS: 'MISSING_REFERENCED_JS',
  CSS: 'MISSING_REFERENCED_CSS',
  FAVICON: 'MISSING_REFERENCED_FAVICON',
  MODULEPRELOAD: 'MISSING_REFERENCED_JS',
})

const SECRET_RULES = [
  {
    category: 'PRIVILEGED_KEY_PATTERN',
    regex: /\bsb_secret_[A-Za-z0-9_-]{8,}\b/i,
  },
  {
    category: 'PRIVILEGED_KEY_PATTERN',
    regex: /\bservice_role\b/i,
  },
  {
    category: 'GITHUB_TOKEN_PATTERN',
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/i,
  },
  {
    category: 'PRIVATE_KEY_PATTERN',
    regex: /-----BEGIN\s+(?:(?:RSA|EC|DSA|OPENSSH|ENCRYPTED)\s+)?PRIVATE\s+KEY-----/i,
  },
  {
    category: 'JWT_PATTERN',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    category: 'CREDENTIAL_URL_PATTERN',
    regex: /https?:\/\/[^/\s:@"'`<>]+:[^/\s@"'`<>]+@[^/\s"'`<>]+/i,
  },
]

class CodedError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

function parseArgs(argv) {
  let distDir = ''
  let basePath = ''
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dist' && i + 1 < argv.length) {
      distDir = argv[i + 1]
      i += 1
    } else if (argv[i] === '--base' && i + 1 < argv.length) {
      basePath = argv[i + 1]
      i += 1
    } else {
      throw new CodedError('INVALID_CLI_ARGS')
    }
  }
  if (!distDir || !basePath) {
    throw new CodedError('MISSING_REQUIRED_ARGS')
  }
  if (
    !basePath.startsWith('/') ||
    !basePath.endsWith('/') ||
    basePath.includes('..') ||
    basePath.includes('\\') ||
    /[\x00-\x1f\s]/.test(basePath)
  ) {
    throw new CodedError('INVALID_BASE_PATH_ARG')
  }
  return { distDir: path.resolve(distDir), basePath }
}

function isProhibitedEnvName(name) {
  const lower = name.toLowerCase()
  return lower === '.env' || lower.startsWith('.env.')
}

function scanTextForSecrets(text) {
  const matched = new Set()
  for (const rule of SECRET_RULES) {
    if (rule.regex.test(text)) {
      matched.add(rule.category)
    }
  }
  return Array.from(matched)
}

function parseTagAttributes(tagSource) {
  const attrs = new Map()
  const attrRegex = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m
  let first = true
  while ((m = attrRegex.exec(tagSource)) !== null) {
    if (first) {
      first = false
      continue
    }
    const key = m[1].toLowerCase()
    const val = m[2] ?? m[3] ?? m[4] ?? ''
    attrs.set(key, val)
  }
  return attrs
}

function extractHtmlAssetReferences(htmlText) {
  // Constrained fail-closed extractor for Vite-generated index.html (strips HTML comments first)
  const stripped = htmlText.replace(/<!--[\s\S]*?-->/g, '')
  const refs = []

  const scriptRegex = /<script\b[^>]*>/gi
  let sm
  while ((sm = scriptRegex.exec(stripped)) !== null) {
    const attrs = parseTagAttributes(sm[0])
    if (attrs.has('src')) {
      refs.push({ kind: 'JS', raw: attrs.get('src') || '' })
    }
  }

  const linkRegex = /<link\b[^>]*>/gi
  let lm
  while ((lm = linkRegex.exec(stripped)) !== null) {
    const attrs = parseTagAttributes(lm[0])
    const relTokens = (attrs.get('rel') || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
    const href = attrs.get('href')
    if (typeof href !== 'string') {
      continue
    }
    if (relTokens.includes('stylesheet')) {
      refs.push({ kind: 'CSS', raw: href })
    } else if (relTokens.includes('modulepreload')) {
      refs.push({ kind: 'MODULEPRELOAD', raw: href })
    } else if (relTokens.includes('icon') || relTokens.includes('apple-touch-icon')) {
      refs.push({ kind: 'FAVICON', raw: href })
    }
  }

  return refs
}

function validateLocalAssetReference(rawRef, kind, basePath, distDir, regularFileRelSet) {
  const trimmed = rawRef.trim()
  if (!trimmed) {
    return { ok: false, categories: ['INVALID_ASSET_REFERENCE'] }
  }
  if (/^(?:https?:)?\/\//i.test(trimmed) || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return { ok: false, categories: ['EXTERNAL_ASSET_REFERENCE'] }
  }
  if (
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    trimmed.includes('//') ||
    /%(?:2e|2f|5c|00)/i.test(trimmed) ||
    /[\x00-\x1f\s?#]/.test(trimmed)
  ) {
    return { ok: false, categories: ['INVALID_ASSET_REFERENCE'] }
  }
  if (!trimmed.startsWith(basePath)) {
    return { ok: false, categories: ['INVALID_BASE_PATH'] }
  }

  const relInsideDist = trimmed.slice(basePath.length)
  if (!relInsideDist || relInsideDist.startsWith('/') || relInsideDist.endsWith('/')) {
    return { ok: false, categories: ['INVALID_ASSET_REFERENCE'] }
  }
  const segments = relInsideDist.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return { ok: false, categories: ['INVALID_ASSET_REFERENCE'] }
    }
  }

  const resolvedAbs = path.resolve(distDir, ...segments)
  const relBack = path.relative(distDir, resolvedAbs)
  if (!relBack || relBack.startsWith('..') || path.isAbsolute(relBack)) {
    return { ok: false, categories: ['INVALID_ASSET_REFERENCE'] }
  }

  const normalizedRel = segments.join('/')
  const categories = []

  // Enforce strict reference-kind to approved extension mapping (RV-J3PRER-V-01)
  const expectedExt = EXPECTED_ASSET_EXTENSION_BY_KIND[kind]
  const actualExt = path.extname(segments[segments.length - 1]).toLowerCase()
  if (!expectedExt || !APPROVED_TEXT_EXTENSIONS.has(actualExt) || actualExt !== expectedExt) {
    categories.push(MISMATCH_CATEGORY_BY_KIND[kind] || 'INVALID_ASSET_REFERENCE')
  }

  // Verify no ancestor segment or target is a symlink and target exists as an approved regular file
  let cursor = distDir
  let pathMissing = false
  let foundSymlink = false
  for (const seg of segments) {
    cursor = path.join(cursor, seg)
    let st
    try {
      st = fs.lstatSync(cursor)
    } catch {
      pathMissing = true
      break
    }
    if (st.isSymbolicLink()) {
      foundSymlink = true
      break
    }
  }

  if (foundSymlink) {
    categories.push('SYMLINK_OR_SPECIAL_FILE')
  } else if (pathMissing || !regularFileRelSet.has(normalizedRel)) {
    categories.push(MISSING_CATEGORY_BY_KIND[kind] || 'MISSING_ASSET_TARGET')
  }

  if (categories.length > 0) {
    return { ok: false, categories }
  }

  return { ok: true, relPath: normalizedRel }
}

function validateArtifact(distDir, basePath) {
  const findings = []
  const regularFileRelSet = new Set()
  let filesDiscovered = 0
  let filesContentScanned = 0
  let filesApprovedBinary = 0
  let filesRejected = 0
  let dirsVisited = 0
  let nextNodeId = 0

  function addFinding(category, targetKind, targetId) {
    findings.push({ category, targetKind, targetId })
  }

  let rootStat
  try {
    rootStat = fs.lstatSync(distDir)
  } catch {
    addFinding('TRAVERSAL_OR_READ_ERROR', 'ROOT', 0)
    return {
      exitCode: EXIT_SCANNER_ERROR,
      status: 'SCANNER_EXECUTION_ERROR',
      findings,
      filesDiscovered,
      filesContentScanned,
      filesApprovedBinary,
      filesRejected,
      dirsVisited,
    }
  }

  if (rootStat.isSymbolicLink()) {
    addFinding('SYMLINK_OR_SPECIAL_FILE', 'ROOT', 0)
    return {
      exitCode: EXIT_VIOLATION,
      status: 'VIOLATION_BLOCKED',
      findings,
      filesDiscovered,
      filesContentScanned,
      filesApprovedBinary,
      filesRejected,
      dirsVisited,
    }
  }

  if (!rootStat.isDirectory()) {
    addFinding('TRAVERSAL_OR_READ_ERROR', 'ROOT', 0)
    return {
      exitCode: EXIT_SCANNER_ERROR,
      status: 'SCANNER_EXECUTION_ERROR',
      findings,
      filesDiscovered,
      filesContentScanned,
      filesApprovedBinary,
      filesRejected,
      dirsVisited,
    }
  }

  let hasIndexHtml = false
  let hasAssetsDir = false
  let assetsRegularFileCount = 0
  let indexContent = null

  function walk(currentAbs, currentRel) {
    dirsVisited += 1
    let entries
    try {
      entries = fs.readdirSync(currentAbs)
    } catch {
      addFinding('TRAVERSAL_OR_READ_ERROR', 'DIR', dirsVisited)
      return 'ERROR'
    }

    entries.sort()
    for (const name of entries) {
      nextNodeId += 1
      const nodeId = nextNodeId
      const childAbs = path.join(currentAbs, name)
      const childRel = currentRel ? `${currentRel}/${name}` : name

      let st
      try {
        st = fs.lstatSync(childAbs)
      } catch {
        addFinding('TRAVERSAL_OR_READ_ERROR', 'NODE', nodeId)
        return 'ERROR'
      }

      if (st.isSymbolicLink()) {
        filesRejected += 1
        addFinding('SYMLINK_OR_SPECIAL_FILE', 'NODE', nodeId)
        continue
      }

      if (st.isDirectory()) {
        if (isProhibitedEnvName(name)) {
          addFinding('PROHIBITED_ENV_DIRECTORY', 'DIR', nodeId)
        }
        const dirNameSecrets = scanTextForSecrets(name)
        if (dirNameSecrets.length > 0) {
          addFinding('SECRET_IN_DIRECTORY_NAME', 'DIR', nodeId)
          for (const cat of dirNameSecrets) {
            addFinding(cat, 'DIR', nodeId)
          }
        }
        if (!currentRel && name === 'assets') {
          hasAssetsDir = true
        }
        const subRes = walk(childAbs, childRel)
        if (subRes === 'ERROR') {
          return 'ERROR'
        }
        continue
      }

      if (!st.isFile()) {
        filesRejected += 1
        addFinding('SYMLINK_OR_SPECIAL_FILE', 'NODE', nodeId)
        continue
      }

      filesDiscovered += 1
      let fileRejected = false

      if (isProhibitedEnvName(name)) {
        fileRejected = true
        addFinding('PROHIBITED_ENV_FILE', 'FILE', nodeId)
      }

      const fileNameSecrets = scanTextForSecrets(name)
      if (fileNameSecrets.length > 0) {
        fileRejected = true
        addFinding('SECRET_IN_FILE_NAME', 'FILE', nodeId)
        for (const cat of fileNameSecrets) {
          addFinding(cat, 'FILE', nodeId)
        }
      }

      const ext = path.extname(name).toLowerCase()
      const isApprovedText = APPROVED_TEXT_EXTENSIONS.has(ext)
      const isApprovedBinary = APPROVED_BINARY_EXTENSIONS.has(ext)

      if (!fileRejected) {
        if (!ext) {
          fileRejected = true
          addFinding('UNAPPROVED_EXTENSIONLESS_FILE', 'FILE', nodeId)
        } else if (!isApprovedText && !isApprovedBinary) {
          fileRejected = true
          addFinding('UNAPPROVED_FILE_TYPE', 'FILE', nodeId)
        }
      }

      // Fail-closed read for all text/unapproved files so secrets inside unknown extensions are also flagged
      let content = null
      if (isApprovedText || fileRejected) {
        try {
          content = fs.readFileSync(childAbs, 'utf8')
        } catch {
          addFinding('TRAVERSAL_OR_READ_ERROR', 'FILE', nodeId)
          return 'ERROR'
        }
        const contentSecrets = scanTextForSecrets(content)
        for (const cat of contentSecrets) {
          addFinding(cat, 'FILE', nodeId)
        }
      }

      if (fileRejected) {
        filesRejected += 1
        continue
      }

      if (isApprovedBinary) {
        filesApprovedBinary += 1
      } else {
        filesContentScanned += 1
      }

      regularFileRelSet.add(childRel)
      if (childRel.startsWith('assets/')) {
        assetsRegularFileCount += 1
      }
      if (!currentRel && name === 'index.html') {
        hasIndexHtml = true
        indexContent = content
      }
    }
    return 'OK'
  }

  const walkStatus = walk(distDir, '')
  if (walkStatus === 'ERROR') {
    return {
      exitCode: EXIT_SCANNER_ERROR,
      status: 'SCANNER_EXECUTION_ERROR',
      findings,
      filesDiscovered,
      filesContentScanned,
      filesApprovedBinary,
      filesRejected,
      dirsVisited,
    }
  }

  if (!hasIndexHtml || !hasAssetsDir || typeof indexContent !== 'string') {
    addFinding('MISSING_INDEX_OR_ASSETS', 'ROOT', 0)
  } else {
    if (assetsRegularFileCount === 0) {
      addFinding('EMPTY_ASSETS_DIR', 'DIR', 0)
    }

    const refs = extractHtmlAssetReferences(indexContent)
    let jsCount = 0
    let cssCount = 0
    let faviconCount = 0
    let refSeq = 0

    for (const ref of refs) {
      refSeq += 1
      if (ref.kind === 'JS') jsCount += 1
      if (ref.kind === 'CSS') cssCount += 1
      if (ref.kind === 'FAVICON') faviconCount += 1

      const check = validateLocalAssetReference(
        ref.raw,
        ref.kind,
        basePath,
        distDir,
        regularFileRelSet,
      )
      if (!check.ok) {
        for (const cat of check.categories) {
          addFinding(cat, 'HTML_REF', refSeq)
        }
      }
    }

    if (jsCount === 0) {
      addFinding('MISSING_REFERENCED_JS', 'HTML_REF', 0)
    }
    if (cssCount === 0) {
      addFinding('MISSING_REFERENCED_CSS', 'HTML_REF', 0)
    }
    if (faviconCount === 0) {
      addFinding('MISSING_REFERENCED_FAVICON', 'HTML_REF', 0)
    }
  }

  if (findings.length > 0) {
    return {
      exitCode: EXIT_VIOLATION,
      status: 'VIOLATION_BLOCKED',
      findings,
      filesDiscovered,
      filesContentScanned,
      filesApprovedBinary,
      filesRejected,
      dirsVisited,
    }
  }

  return {
    exitCode: EXIT_PASS,
    status: 'PASS',
    findings: [],
    filesDiscovered,
    filesContentScanned,
    filesApprovedBinary,
    filesRejected,
    dirsVisited,
  }
}

try {
  const { distDir, basePath } = parseArgs(process.argv.slice(2))
  const result = validateArtifact(distDir, basePath)
  process.stdout.write(
    `VALIDATOR_STATUS=${result.status} FILES_DISCOVERED=${result.filesDiscovered} FILES_CONTENT_SCANNED=${result.filesContentScanned} FILES_APPROVED_BINARY=${result.filesApprovedBinary} FILES_REJECTED=${result.filesRejected} DIRS_VISITED=${result.dirsVisited} FINDINGS=${result.findings.length}\n`,
  )
  for (const f of result.findings) {
    process.stdout.write(
      `FINDING category=${f.category} target_kind=${f.targetKind} target_id=${f.targetId}\n`,
    )
  }
  process.exit(result.exitCode)
} catch (err) {
  const safeCode = err instanceof CodedError ? err.code : 'UNEXPECTED_VALIDATOR_ERROR'
  process.stderr.write(`SCANNER_EXECUTION_ERROR code=${safeCode}\n`)
  process.exit(EXIT_SCANNER_ERROR)
}
