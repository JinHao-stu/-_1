const ASSERTION_TERMS = /提升|降低|提高|下降|导致|支持|反对|矛盾|优于|劣于|因果|improve|reduce|increase|decrease|supports|contradicts|causes/iu

export function extractEvidenceClaims(content, urls, maxClaims = 6, maxPairs = 30) {
  const links = [...new Set((Array.isArray(urls) ? urls : []).map(String))]
    .filter((url) => /^https?:\/\//i.test(url))
    .slice(0, 8)
  if (!links.length) return []
  const plain = String(content || '')
    .replace(/```[\s\S]*?```/giu, ' ')
    .replace(/`[^`]*`/giu, ' ')
    .replace(/!?\[[^\]]*\]\([^)]*\)/giu, ' ')
    .replace(/^[#>*+-]+\s*/gmu, '')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n+/gu, '\n')
    .trim()
  const sentences = plain
    .split(/(?<=[。！？])|(?<=[.!?])(?=\s)|\n/u)
    .map((sentence) => sentence.replace(/\s+/gu, ' ').trim())
    .filter((sentence) => sentence.length >= 12 && sentence.length <= 500)
    .filter((sentence) => /\d/u.test(sentence) || ASSERTION_TERMS.test(sentence))
  const unique = [...new Set(sentences)].slice(0, Math.max(1, maxClaims))
  const claims = []
  for (const text of unique) {
    for (const url of links) {
      claims.push({ id: `c${claims.length + 1}`, url, text })
      if (claims.length >= maxPairs) return claims
    }
  }
  return claims
}
