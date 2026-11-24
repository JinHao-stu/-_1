import katex from 'katex'
import 'katex/dist/katex.min.css'

/**
 * 只允许安全输出：throwOnError=false 保证语法错误不会抛异常，
 * trust=false 禁止 \href/\includegraphics 之类的注入面。
 */
export function katexRender(tex, block = false) {
  const source = String(tex ?? '')
  if (!source.trim()) return { html: '', error: 'empty' }
  try {
    const html = katex.renderToString(source, {
      displayMode: Boolean(block),
      throwOnError: false,
      errorColor: '#b0501e',
      output: 'htmlAndMathml',
      strict: 'ignore',
      trust: false,
    })
    const failed = html.includes('katex-error')
    return { html, error: failed ? 'katex-error' : '' }
  } catch (error) {
    return { html: '', error: String(error?.message || error) }
  }
}
