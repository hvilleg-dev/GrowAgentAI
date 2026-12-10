import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import type { AppDispatch, RootState } from '@/store'
import { register as registerAction } from '@/store/slices/authSlice'
import PasswordInputRegister from '@/components/PasswordInputRegister'
import CountrySelect from '@/components/CountrySelect'
import { isSafetyCountry } from '@/config/safetyCountries'
import { ageProblem, ageErrorKeyFromCode, needsParentalConsent, parseAge, type AgeErrorKey } from '@/config/ageGate'

const registerSchema = z
  .object({
    name: z.string().min(2, 'Name must be at least 2 characters'),
    email: z.string().email('Invalid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string(),
    // Validated in onSubmit (minimum age and, at 16 and 17, the parents' authorization).
    edad: z.string().optional(),
    parentalConsent: z.boolean().optional(),
    // Optional: '' means "other / prefer not to say" and nothing is sent.
    pais: z.string().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ['confirmPassword'],
  })

type RegisterFormData = z.infer<typeof registerSchema>

export default function RegisterPage() {
  const dispatch = useDispatch<AppDispatch>()
  const navigate = useNavigate()
  const { loading, error } = useSelector((state: RootState) => state.auth)
  const { t } = useTranslation()
  const [serverError, setServerError] = useState<string | null>(null)
  const [ageError, setAgeError] = useState<AgeErrorKey | null>(null)

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: { pais: '', edad: '', parentalConsent: false },
  })

  const askParentalConsent = needsParentalConsent(parseAge(watch('edad')))

  const onSubmit = async (data: RegisterFormData) => {
    setServerError(null)
    const problem = ageProblem(data.edad, !!data.parentalConsent)
    setAgeError(problem)
    if (problem) return
    const edad = parseAge(data.edad) as number
    const result = await dispatch(
      registerAction({
        email: data.email,
        password: data.password,
        name: data.name,
        edad,
        parentalConsent: needsParentalConsent(edad) ? true : undefined,
        pais: isSafetyCountry(data.pais) ? data.pais : undefined,
      }),
    )
    if (registerAction.fulfilled.match(result)) {
      navigate('/')
    } else {
      const fromServer = ageErrorKeyFromCode(result.payload)
      if (fromServer) setAgeError(fromServer)
      else setServerError('Registration failed. Please try again.')
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800 p-4">
      <div className="w-full max-w-md bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6 sm:p-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-center mb-2 text-gray-800 dark:text-gray-100">
          GrowAgentAI
        </h1>
        <p className="text-center text-sm sm:text-base text-gray-600 dark:text-gray-400 mb-8">Create your account</p>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          {serverError && (
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 text-red-700 dark:text-red-400 px-4 py-3 rounded text-sm sm:text-base">
              {serverError}
            </div>
          )}

          {/* Name */}
          <div>
            <label className="block text-sm sm:text-base font-medium text-gray-700 dark:text-gray-300 mb-2">
              Full Name
            </label>
            <input
              {...register('name')}
              placeholder="John Doe"
              autoComplete="name"
              className="w-full px-4 py-2 md:py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-base md:text-lg dark:bg-gray-700 dark:border-gray-600 dark:text-gray-100"
            />
            {errors.name && (
              <p className="text-red-500 dark:text-red-400 text-xs sm:text-sm mt-1">{errors.name.message}</p>
            )}
          </div>

          {/* Email */}
          <div>
            <label className="block text-sm sm:text-base font-medium text-gray-700 dark:text-gray-300 mb-2">
              Email
            </label>
            <input
              {...register('email')}
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              className="w-full px-4 py-2 md:py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-base md:text-lg dark:bg-gray-700 dark:border-gray-600 dark:text-gray-100"
            />
            {errors.email && (
              <p className="text-red-500 dark:text-red-400 text-xs sm:text-sm mt-1">{errors.email.message}</p>
            )}
          </div>

          {/* Password */}
          <PasswordInputRegister
            label="Password"
            placeholder="••••••••"
            autoComplete="new-password"
            error={errors.password?.message}
            {...register('password')}
          />

          {/* Confirm Password */}
          <PasswordInputRegister
            label="Confirm Password"
            placeholder="••••••••"
            autoComplete="new-password"
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />

          {/* Age: the app is for people of 16 or over; at 16 and 17 the parents' authorization is stated */}
          <div>
            <label
              htmlFor="register-age"
              className="block text-sm sm:text-base font-medium text-gray-700 dark:text-gray-300 mb-2"
            >
              {t('age.label')} <span className="text-red-500">*</span>
            </label>
            <input
              id="register-age"
              {...register('edad')}
              type="number"
              inputMode="numeric"
              placeholder={t('age.placeholder')}
              className="w-full px-4 py-2 md:py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-base md:text-lg dark:bg-gray-700 dark:border-gray-600 dark:text-gray-100"
            />
            {askParentalConsent && (
              <label className="mt-3 flex items-start gap-2 text-sm sm:text-base text-gray-700 dark:text-gray-300">
                <input
                  type="checkbox"
                  data-testid="register-parental-consent"
                  {...register('parentalConsent')}
                  className="mt-1 h-4 w-4"
                />
                <span>{t('age.parentalConsent')}</span>
              </label>
            )}
            {ageError && (
              <p role="alert" data-testid="register-age-error" className="text-red-500 dark:text-red-400 text-xs sm:text-sm mt-1">
                {t(ageError)}
              </p>
            )}
          </div>

          {/* Country (optional) */}
          <div>
            <label
              htmlFor="register-country"
              className="block text-sm sm:text-base font-medium text-gray-700 dark:text-gray-300 mb-2"
            >
              {t('country.label')} <span className="text-gray-400 text-xs">{t('country.optional')}</span>
            </label>
            <CountrySelect
              id="register-country"
              value={watch('pais') ?? ''}
              onChange={(value) => setValue('pais', value)}
            />
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1">{t('country.help')}</p>
          </div>

          <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 text-center">
            After registering, complete your Coaching Profile in Settings.
          </p>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-indigo-600 text-white py-3 rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed font-medium text-base sm:text-lg min-h-12"
          >
            {loading ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <p className="text-center mt-6 text-sm sm:text-base text-gray-600 dark:text-gray-400">
          Already have an account?{' '}
          <Link to="/login" className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 font-medium">
            Login
          </Link>
        </p>
      </div>
    </div>
  )
}
