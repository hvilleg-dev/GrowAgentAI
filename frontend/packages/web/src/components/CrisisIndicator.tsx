import { useTranslation } from 'react-i18next'
import type { CrisisLevel } from '@/types'

interface Props {
  level: CrisisLevel
}

const crisisConfig = {
  critico: {
    color: '#dc2626',
    bgColor: 'bg-red-50',
    textColor: 'text-red-700',
    label: 'Critical',
    labelKey: 'crisis.criticalRisk',
    icon: '🚨',
  },
  alto: {
    color: '#f97316',
    bgColor: 'bg-orange-50',
    textColor: 'text-orange-700',
    label: 'High',
    labelKey: 'crisis.highRisk',
    icon: '⚠️',
  },
  medio: {
    color: '#eab308',
    bgColor: 'bg-yellow-50',
    textColor: 'text-yellow-700',
    label: 'Medium',
    labelKey: 'crisis.mediumRisk',
    icon: '⚡',
  },
  bajo: {
    color: '#84cc16',
    bgColor: 'bg-lime-50',
    textColor: 'text-lime-700',
    label: 'Low',
    labelKey: 'crisis.lowRisk',
    icon: '✓',
  },
  ninguno: {
    color: '#22c55e',
    bgColor: 'bg-green-50',
    textColor: 'text-green-700',
    label: 'None',
    labelKey: 'crisis.noRisk',
    icon: '✓',
  },
}

export default function CrisisIndicator({ level }: Props) {
  const { t } = useTranslation()
  const config = crisisConfig[level]
  // A level this component does not know is simply not shown (it must never break the chat).
  if (!config) return null

  return (
    <div className={`${config.bgColor} ${config.textColor} px-3 py-1 rounded-full flex items-center gap-1`}>
      <span>{config.icon}</span>
      <span className="text-xs font-medium">{t(config.labelKey, config.label)}</span>
    </div>
  )
}
