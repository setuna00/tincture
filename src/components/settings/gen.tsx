import { currentLang, t as tr } from '@/i18n'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'cn'
import { Seg } from '@/components/seg'
import { Page, Section, Row, Collapse } from '@/components/settings/kit'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { DEFAULT_FILENAME_TEMPLATE, renderFilename, TemplateError, type FilenameMeta } from '@/lib/filename-template'
import { TRANSPARENCY_BG, useNai, type TransparencyBg } from '@/store/nai'

const TRANSPARENCY_LABEL: Record<TransparencyBg, string> = {
  get checker() { return tr('settings.checkerTheme') },
  get checkerLight() { return tr('settings.checkerLight') },
  get checkerDark() { return tr('settings.checkerDark') },
  get none() { return tr('settings.none') },
  get black() { return tr('settings.black') },
  get white() { return tr('settings.white') },
  get gray() { return tr('settings.gray') },
  get red() { return tr('settings.red') },
  get green() { return tr('settings.green') },
  get blue() { return tr('settings.blue') },
  get custom() { return tr('settings.customColor') },
}

export function GenSettings() {
  useTranslation()
  const nai = useNai()
  const set = nai.set
  return (
    <Page title={tr('settings.generation')} testId="gen-settings">
      <Section title={tr('settings.generate')}>
        <Row label={tr('settings.stream')} hint={nai.stream ? tr('settings.streamOn') : tr('settings.streamOff')}>
          {({ describedBy }) => (
            <Switch aria-describedby={describedBy} checked={nai.stream} onCheckedChange={(v) => set({ stream: v })} aria-label={tr('settings.stream')} data-testid="set-stream" />
          )}
        </Row>
        <div className="transition-opacity duration-200 data-[off]:opacity-45" data-off={nai.stream ? undefined : ''}>
          <Row label={tr('settings.rawIntermediates')} hint={nai.rawIntermediates ? tr('settings.rawOn') : tr('settings.rawOff')} indent>
            {({ describedBy }) => (
              <Switch aria-describedby={describedBy} className="data-disabled:opacity-100" checked={nai.rawIntermediates} disabled={!nai.stream} onCheckedChange={(v) => set({ rawIntermediates: v })} aria-label={tr('settings.rawIntermediates')} data-testid="set-raw" />
            )}
          </Row>
        </div>
        <Row label={tr('settings.alphaMode')} hint={nai.straightAlpha ? tr('settings.straightAlphaHint') : tr('settings.premultipliedAlphaHint')}>
          {({ labelId, describedBy }) => (
            <Seg aria-labelledby={labelId} aria-describedby={describedBy} value={nai.straightAlpha ? 'straight' : 'pre'} onChange={(v) => set({ straightAlpha: v === 'straight' })} options={{ straight: 'Straight', pre: 'Premultiplied' }} testId="set-alpha" />
          )}
        </Row>
        <Row label={tr('settings.confirmGeneration')} hint={nai.confirmSpend ? tr('settings.confirmAnlas') : tr('settings.generateDirectHint')}>
          {({ describedBy }) => (
            <Switch aria-describedby={describedBy} checked={nai.confirmSpend} onCheckedChange={(v) => set({ confirmSpend: v })} aria-label={tr('settings.confirmGeneration')} data-testid="set-confirm-spend" />
          )}
        </Row>
      </Section>
      <Section title={tr('common.save')}>
        <Row label={tr('settings.imageFormat')} hint={nai.imageFormat === 'png' ? tr('settings.pngHint') : tr('settings.webpHint')}>
          {({ labelId, describedBy }) => (
            <Seg aria-labelledby={labelId} aria-describedby={describedBy} value={nai.imageFormat} onChange={(v) => set({ imageFormat: v })} options={{ png: 'PNG', webp: 'WebP' }} testId="set-format" />
          )}
        </Row>
        <FilenameRow />
      </Section>
      <Section title={tr('settings.display')}>
        <Row label={tr('settings.transparencyBackground')} hint={tr('settings.displayOnly')}>
          {({ describedBy }) => (
            <div className="flex items-center gap-2">
              {nai.transparencyBg === 'custom' && (
                <input
                  type="color"
                  aria-describedby={describedBy}
                  className="h-7 w-9 cursor-pointer rounded-md border border-line bg-transparent p-0.5"
                  value={nai.transparencyColor}
                  onChange={(e) => set({ transparencyColor: e.target.value })}
                  aria-label={tr('settings.customColor')}
                  data-testid="set-transparency-color"
                />
              )}
              <Select value={nai.transparencyBg} onValueChange={(v) => set({ transparencyBg: v as TransparencyBg })}>
                <SelectTrigger aria-describedby={describedBy} className="w-40 text-[12px]" aria-label={tr('settings.transparencyBackground')} data-testid="set-transparency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TRANSPARENCY_BG.map((k) => (
                    <SelectItem key={k} value={k}>
                      {TRANSPARENCY_LABEL[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </Row>
      </Section>
    </Page>
  )
}

const FILENAME_SAMPLE: FilenameMeta = {
  prompt: '1girl, cherry blossoms, outdoors, smile, looking at viewer',
  get name() { return tr('settings.filenameSample') },
  seed: 1431428736,
  model: 'nai-diffusion-5-full',
  width: 832,
  height: 1216,
  index: 0,
  id: 'a1b2c3',
  type: '',
  characters: [{ prompt: 'girl, frieren, elf, white hair' }],
}

function FilenameRow() {
  useTranslation()
  const on = useNai((s) => s.filenameTemplateOn)
  const text = useNai((s) => s.filenameTemplate)
  const set = useNai((s) => s.set)
  const [now] = useState(() => new Date())
  let preview = ''
  let error = ''
  try {
    preview = renderFilename(text || DEFAULT_FILENAME_TEMPLATE, { ...FILENAME_SAMPLE, date: now })
  } catch (e) {
    error = e instanceof TemplateError ? e.message : currentLang() === 'zh' ? String(e) : tr('settings.invalidTemplate')
  }
  return (
    <div>
      <Row label={tr('settings.filenameTemplate')} hint={on ? tr('settings.filenameOn') : tr('settings.filenameOff')}>
        {({ describedBy }) => (
          <Switch aria-describedby={describedBy} checked={on} onCheckedChange={(v) => set({ filenameTemplateOn: v })} aria-label={tr('settings.filenameTemplate')} data-testid="set-filename-on" />
        )}
      </Row>
      <Collapse open={on} testId="filename-wrap">
        <div className="flex flex-col gap-1.5 pr-4 pb-3 pl-10">
          <input
            className="h-7 w-full rounded-md border border-line bg-surface-2/60 px-2 font-mono text-[12px] text-ink-1 outline-none focus:border-lamp-text"
            value={text}
            placeholder={DEFAULT_FILENAME_TEMPLATE}
            spellCheck={false}
            onChange={(e) => set({ filenameTemplate: e.target.value })}
            aria-label={tr('settings.template')}
            data-testid="set-filename"
          />
          <span className={cn('truncate text-[12px]', error ? 'text-danger' : 'text-ink-2')} data-testid="filename-preview">
            {error || (
              <>
                {tr('settings.preview')}<span className="font-mono">{preview}.png</span>
              </>
            )}
          </span>
          <span className="text-[12px] leading-relaxed text-ink-2">
            {tr('settings.variables')}<code className="font-mono">{'{prompt} {name} {seed} {date} {time} {model} {modelname} {resolution} {width} {height} {index} {id} {type} {characters}'}</code>{tr('settings.filters')}<code className="font-mono">{tr('settings.textFilters')}
          </code> · {'{characters}'}{tr('settings.charactersOnly')}{' '}
            <code className="font-mono">{tr('settings.characterFilters')}</code> · <code className="font-mono">{'{{'}</code>{tr('settings.literal')}{'{'}
          </span>
        </div>
      </Collapse>
    </div>
  )
}
