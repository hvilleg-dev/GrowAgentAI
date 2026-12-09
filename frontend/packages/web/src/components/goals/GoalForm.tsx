import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'

type GoalFormData = {
  description: string
  goal: string
}

interface Props {
  onClose: () => void
  onSubmit?: (data: GoalFormData) => unknown
}

export default function GoalForm(props: Props) {
  const { t } = useTranslation()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const goalSchema = z.object({
    description: z.string().min(1, t('goals.descriptionRequired')),
    goal: z.string().min(1, t('goals.goalRequired')),
  })

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<GoalFormData>({
    resolver: zodResolver(goalSchema),
  })

  const onSubmit = async (data: GoalFormData) => {
    setIsSubmitting(true)
    setSubmitError(null)
    try {
      if (props.onSubmit) await props.onSubmit(data)
      props.onClose()
    } catch (err) {
      console.error('Error creating goal:', err)
      setSubmitError(t('goals.createFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-gray-100">{t('goals.createNewGoal')}</h3>

      {/* Goal Description */}
      <div>
        <label className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('goals.goalDescription')}
        </label>
        <input
          {...register('description')}
          placeholder={t('goals.descriptionPlaceholder')}
          className="w-full px-3 py-2 sm:py-3 border border-gray-300 dark:border-gray-600 rounded-lg text-sm sm:text-base focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:bg-gray-700 dark:text-gray-100 min-h-[44px]"
        />
        {errors.description && (
          <p className="text-red-500 dark:text-red-400 text-xs sm:text-sm mt-1">{errors.description.message}</p>
        )}
      </div>

      {/* Keep the first step intentionally simple. The coach explores the rest later. */}
      <div>
        <label className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t('goals.goal')}
        </label>
        <textarea
          {...register('goal')}
          placeholder={t('goals.goalPlaceholder')}
          className="w-full px-3 py-3 border border-gray-300 dark:border-gray-600 rounded-lg text-sm sm:text-base focus:outline-none focus:ring-2 focus:ring-indigo-500 min-h-24 dark:bg-gray-700 dark:text-gray-100"
        />
        {errors.goal && <p className="text-red-500 dark:text-red-400 text-xs sm:text-sm mt-1">{errors.goal.message}</p>}
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">{t('goals.coachWillExplore')}</p>
      </div>

      {submitError && (
        <p role="alert" className="text-red-600 dark:text-red-400 text-sm">{submitError}</p>
      )}

      {/* Buttons */}
      <div className="flex gap-2 justify-end">
        <button
          type="button"
          onClick={props.onClose}
          className="px-4 py-2 text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
        >
          {isSubmitting ? t('goals.creating') : t('goals.create')}
        </button>
      </div>
    </form>
  )
}
