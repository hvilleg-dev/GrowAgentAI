import { useTranslation } from 'react-i18next'
import { SAFETY_COUNTRIES } from '@/config/safetyCountries'

interface Props {
  id: string
  /** ISO alpha-2 code, or '' for "other / not listed". */
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
}

/** Optional country choice: the countries with validated help resources, plus "other". */
export default function CountrySelect({ id, value, onChange, disabled, className }: Props) {
  const { t } = useTranslation()
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className={
        className ??
        'w-full px-4 py-2 md:py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-base md:text-lg dark:bg-gray-700 dark:border-gray-600 dark:text-gray-100'
      }
    >
      <option value="">{t('country.other', 'Otro / prefiero no indicarlo')}</option>
      {SAFETY_COUNTRIES.map((code) => (
        <option key={code} value={code}>
          {t(`country.names.${code}`, code)}
        </option>
      ))}
    </select>
  )
}
