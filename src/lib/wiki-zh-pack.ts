import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { currentLang } from '@/i18n'
import wikiZhUrl from '@/assets/tags/wiki.json.gz?url'
import { fetchJsonGz } from './tag-data'
import { lazyLoad } from './lazy-load'
import { parseWikiZh, type WikiZh, type WikiZhFile } from './wiki-zh'

let wikiZh: WikiZh | null = null
const loadPack = lazyLoad(() => fetchJsonGz<WikiZhFile>(new URL(wikiZhUrl, location.href).href)
  .then((f) => (wikiZh = parseWikiZh(f))))
export function loadWikiZh(): Promise<WikiZh | null> {
  if (currentLang() === 'en') return Promise.resolve(null)
  return loadPack()
    .catch((e) => {
      console.error('中文释义加载失败', e)
      return null
    })
}

export function useWikiZh(): WikiZh | null {
  return useWikiZhPack(true).pack
}

export function useWikiZhPack(enabled: boolean): { pack: WikiZh | null; done: boolean } {
  useTranslation()
  const chinese = currentLang() === 'zh'
  const [st, setSt] = useState(() => ({ pack: wikiZh, done: !!wikiZh }))
  useEffect(() => {
    let alive = true
    if (chinese && enabled && !st.pack) loadWikiZh().then((x) => alive && setSt({ pack: x, done: true }))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, chinese])
  return chinese ? st : { pack: null, done: true }
}
