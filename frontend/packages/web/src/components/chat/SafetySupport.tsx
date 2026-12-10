import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CrisisLevel, SafetyResources } from '@/types'

/** Generic international directory; the same address the server falls back to for an unknown country. */
const DIRECTORY_URL = 'https://findahelpline.com/'

interface Props {
  level: Extract<CrisisLevel, 'alto' | 'critico'>
  /** Resources the server sent with the safety reply. Missing -> generic guidance, never invented numbers. */
  resources?: SafetyResources | null
}

/** Only digits, plus, star and hash can go into a tel: link. */
const safeTel = (value: string): string | null => (/^[+\d*#]+$/.test(value) ? value : null)
const safeHttps = (value: string | undefined): string | null => (value && /^https:\/\//i.test(value) ? value : null)

function PhoneLink({ label, phone, tel, emphasis }: { label: string; phone: string; tel: string; emphasis?: boolean }) {
  const href = safeTel(tel)
  const text = <span className={emphasis ? 'text-lg font-bold' : 'font-semibold'}>{phone}</span>
  return (
    <span>
      {href ? (
        <a href={`tel:${href}`} aria-label={`${label} ${phone}`} className="underline underline-offset-2">
          {text}
        </a>
      ) : (
        text
      )}
    </span>
  )
}

function ResourceList({ resources, onDark }: { resources?: SafetyResources | null; onDark: boolean }) {
  const { t } = useTranslation()
  const muted = onDark ? 'text-red-100' : 'text-gray-700 dark:text-gray-300'
  const directory = safeHttps(resources?.directoryUrl) ?? DIRECTORY_URL
  const hasNumbers = !!resources && (resources.crisisLines.length > 0 || resources.emergency.length > 0)

  return (
    <div className="space-y-3 text-sm">
      {resources && resources.emergency.length > 0 && (
        <div data-testid="safety-emergency-numbers">
          <p className="font-semibold">{t('safety.emergencyHeading', 'Emergencias')}</p>
          <ul className="mt-1 space-y-1">
            {resources.emergency.map((item) => (
              <li key={`${item.name}-${item.phone}`}>
                {item.name}: <PhoneLink label={item.name} phone={item.phone} tel={item.tel} emphasis />
              </li>
            ))}
          </ul>
        </div>
      )}

      {resources && resources.crisisLines.length > 0 && (
        <div data-testid="safety-help-lines">
          <p className="font-semibold">{t('safety.linesHeading', 'Líneas de ayuda')}</p>
          <ul className="mt-1 space-y-2">
            {resources.crisisLines.map((line) => {
              const chat = safeHttps(line.chatUrl)
              return (
                <li key={`${line.name}-${line.phone}`}>
                  <div>
                    {line.name}: <PhoneLink label={line.name} phone={line.phone} tel={line.tel} emphasis />
                  </div>
                  <div className={muted}>
                    {line.instructions} · {t('safety.hours', { hours: line.hours, defaultValue: 'Disponible: {{hours}}' })}
                  </div>
                  {line.sms && (
                    <div className={muted}>
                      {t('safety.textTo', {
                        keyword: line.sms.body,
                        number: line.sms.number,
                        defaultValue: 'Por mensaje de texto: escribe «{{keyword}}» al {{number}}',
                      })}
                    </div>
                  )}
                  {chat && (
                    <div>
                      <a href={chat} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                        {t('safety.chat', 'Chat en línea')}
                      </a>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {!hasNumbers && (
        <p>{resources?.emergencyHint || t('safety.contactEmergency', 'Llama al número de emergencias de tu país.')}</p>
      )}

      <p className={muted}>
        {t('safety.directoryLead', 'Más líneas de ayuda en todo el mundo:')}{' '}
        <a href={directory} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
          {directory.replace(/^https:\/\//i, '').replace(/\/$/, '')}
        </a>
      </p>
    </div>
  )
}

/** The numbers to call, one line each of name and phone, with nothing else: what stays on screen for IMMINENT. */
function QuickCalls({ resources }: { resources: SafetyResources }) {
  const items = [
    ...resources.emergency.map(({ name, phone, tel }) => ({ name, phone, tel })),
    ...resources.crisisLines.map(({ name, phone, tel }) => ({ name, phone, tel })),
  ]
  return (
    <ul data-testid="safety-quick-calls" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {items.map((item) => (
        <li key={`${item.name}-${item.phone}`}>
          {item.name}: <PhoneLink label={item.name} phone={item.phone} tel={item.tel} emphasis />
        </li>
      ))}
    </ul>
  )
}

/**
 * Help resources shown for the session once the coach answered with a safety message.
 *  - IMMINENT ('critico'): an emergency strip that always stays in view and cannot be closed. It is kept small
 *    (title and the numbers to call) so the person can keep writing; the instructions, hours and the directory
 *    are behind a button and, when open, scroll inside the strip instead of pushing the chat off the screen.
 *  - RISK ('alto'): a card with the same resources that the person can fold away.
 */
export default function SafetySupport({ level, resources }: Props) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)

  if (level === 'critico') {
    const hasNumbers = !!resources && (resources.crisisLines.length > 0 || resources.emergency.length > 0)
    return (
      <div
        role="alert"
        data-testid="safety-emergency-block"
        className="sticky top-0 z-20 max-h-[45vh] overflow-y-auto bg-red-700 text-white px-4 py-2 shadow-md"
      >
        <p className="font-bold leading-tight">{t('safety.imminent.title', 'Tu seguridad es lo más importante ahora')}</p>
        {hasNumbers && resources ? (
          <>
            <div className="mt-1">
              <QuickCalls resources={resources} />
            </div>
            <button
              type="button"
              aria-expanded={expanded}
              data-testid="safety-emergency-toggle"
              onClick={() => setExpanded((open) => !open)}
              className="mt-1 text-sm underline underline-offset-2"
            >
              {expanded ? t('safety.imminent.less', 'Ocultar detalles') : t('safety.imminent.more', 'Más información')}
            </button>
            {expanded && (
              <div data-testid="safety-emergency-details" className="mt-2">
                <p className="text-sm mb-2">
                  {t('safety.imminent.body', 'Si estás en peligro inmediato, llama ahora a emergencias o pide a alguien cercano que esté contigo.')}
                </p>
                <ResourceList resources={resources} onDark />
              </div>
            )}
          </>
        ) : (
          <>
            <p className="text-sm mb-2">
              {t('safety.imminent.body', 'Si estás en peligro inmediato, llama ahora a emergencias o pide a alguien cercano que esté contigo.')}
            </p>
            <ResourceList resources={resources} onDark />
          </>
        )}
      </div>
    )
  }

  return (
    <details
      open
      data-testid="safety-risk-card"
      className="bg-amber-50 dark:bg-amber-900/20 border-b border-amber-200 dark:border-amber-700 text-amber-900 dark:text-amber-100 px-4 py-3"
    >
      <summary className="cursor-pointer font-semibold">{t('safety.risk.title', 'No tienes que pasar por esto sin apoyo')}</summary>
      <p className="text-sm my-2">
        {t('safety.risk.body', 'Hay personas preparadas para escucharte ahora mismo. Puedes contactarlas gratis y de forma confidencial.')}
      </p>
      <ResourceList resources={resources} onDark={false} />
    </details>
  )
}
