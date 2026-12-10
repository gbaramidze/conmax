import { tr } from '@/lib/tr'
import i18next from '@/lib/i18n'
import { Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { VoiceLang } from '@/features/notes/voice-parse'

/**
 * Голосовой ввод заметки встроенным распознаванием речи браузера (Web Speech API).
 * Звук не записывается и никуда не сохраняется: браузер сразу отдаёт текст, а мы храним только его.
 * Язык речи — язык интерфейса: грузинский, английский или русский.
 */

// в lib.dom этих типов нет: описываем то, чем пользуемся
interface SpeechAlternative { transcript: string }
interface SpeechResult { isFinal: boolean; 0: SpeechAlternative; length: number }
interface SpeechResultEvent { results: { length: number; [i: number]: SpeechResult } }
interface SpeechErrorEvent { error: string }
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: SpeechResultEvent) => void) | null
  onerror: ((e: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

function voiceLang(): VoiceLang {
  const l = i18next.language
  return l === 'ka' || l === 'en' ? l : 'ru'
}

const BCP47: Record<VoiceLang, string> = { ka: 'ka-GE', en: 'en-US', ru: 'ru-RU' }

function errorText(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return tr('Нет доступа к микрофону. Разрешите его в настройках браузера.')
    case 'no-speech':
      return tr('Ничего не расслышали. Нажмите «Сказать» и говорите сразу.')
    case 'audio-capture':
      return tr('Микрофон не найден.')
    case 'network':
      return tr('Для распознавания речи нужен интернет.')
    case 'language-not-supported':
    case 'language-unavailable':
      return tr('Этот браузер не распознаёт речь на языке интерфейса. Попробуйте Chrome.')
    default:
      return tr('Не удалось распознать речь. Попробуйте ещё раз.')
  }
}

/**
 * Кнопка «Сказать»: слушает одну фразу и отдаёт распознанный текст. Пока человек говорит — показывает, что уже услышано.
 * В браузере без распознавания речи (Firefox и др.) кнопки нет.
 */
export function VoiceNoteButton({ onResult }: { onResult: (transcript: string, lang: VoiceLang) => void }) {
  const [Ctor] = useState(recognitionCtor)
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const rec = useRef<Recognition | null>(null)
  // распознавание кончается позже клика: берём свежий обработчик (с текущим местом), а не тот, что был при старте
  const onResultRef = useRef(onResult)
  useEffect(() => {
    onResultRef.current = onResult
  }, [onResult])

  // форму закрыли посреди фразы — микрофон отпускаем
  useEffect(() => () => rec.current?.abort(), [])

  if (!Ctor) return null

  const start = () => {
    const lang = voiceLang()
    const r = new Ctor()
    r.lang = BCP47[lang]
    r.continuous = false // одна фраза: распознавание заканчивается само после паузы
    r.interimResults = true
    r.maxAlternatives = 1
    let final = ''
    let failed = false
    r.onresult = (e) => {
      let done = ''
      let interim = ''
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) done += res[0].transcript
        else interim += res[0].transcript
      }
      final = done
      setHeard((done + ' ' + interim).trim())
    }
    r.onerror = (e) => {
      if (e.error === 'aborted') return
      failed = true
      toast.error(errorText(e.error))
    }
    r.onend = () => {
      rec.current = null
      setListening(false)
      setHeard('')
      if (!failed && final.trim()) onResultRef.current(final.trim(), lang)
    }
    rec.current = r
    setHeard('')
    setListening(true)
    try {
      r.start()
    } catch {
      rec.current = null
      setListening(false)
      toast.error(errorText(''))
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        size="lg"
        variant={listening ? 'default' : 'outline'}
        className="w-full"
        aria-pressed={listening}
        onClick={() => (listening ? rec.current?.stop() : start())}
      >
        {listening ? (
          <>
            <Square className="fill-current" />
            {tr('Слушаю… нажмите, чтобы закончить')}
          </>
        ) : (
          <>
            <Mic />
            {tr('Сказать')}
          </>
        )}
      </Button>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {listening
          ? heard || tr('Говорите: этаж, номер помещения и что случилось.')
          : tr('Например: «второй этаж, номер 2012, трещина в стяжке» — место и текст заполнятся сами. Звук не сохраняется.')}
      </p>
    </div>
  )
}
