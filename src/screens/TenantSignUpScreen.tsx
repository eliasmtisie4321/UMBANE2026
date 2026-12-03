import { Mail, Phone, User } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Button, Input } from '@/components/ui'
import { AuthLayout } from '@/layouts/AuthLayout'
import { signUpTenant } from '@/services/tenantSignUp'
import { normalizePhone } from '@/utils/phone'
import { isValidEmail } from '@/utils/validation'

type Field = 'fullName' | 'email' | 'phone'

/**
 * Tenants create their own portal account. They confirm their email from the link we send and
 * choose a password on the Welcome page. Their account sees nothing until the property manager
 * links it to their home (docs/EMPLOYEE-TENANT-PORTALS.md).
 */
export default function TenantSignUpScreen() {
  const [values, setValues] = useState({ fullName: '', email: '', phone: '' })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)

  const set = (field: Field, value: string) => setValues((v) => ({ ...v, [field]: value }))

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next: typeof errors = {}
    if (values.fullName.trim().length < 2) next.fullName = 'Enter your full name.'
    if (!values.email.trim()) next.email = 'Enter your email address.'
    else if (!isValidEmail(values.email)) next.email = 'Enter a valid email address.'
    const phone = values.phone.trim() ? normalizePhone(values.phone) : ''
    if (phone === null || (phone && !/^\+27\d{9}$/.test(phone))) {
      next.phone = 'Enter a South African number, for example 082 441 9082.'
    }
    setErrors(next)
    setFormError(null)
    if (Object.keys(next).length > 0) return

    setSubmitting(true)
    const result = await signUpTenant({
      fullName: values.fullName.trim(),
      email: values.email.trim(),
      phone: phone ?? '',
    })
    setSubmitting(false)
    if (result.ok) return setSentTo(values.email.trim())
    const field = result.error.field
    if (field === 'fullName' || field === 'email' || field === 'phone') {
      setErrors({ [field]: result.error.message })
    } else {
      setFormError(result.error.message)
    }
  }

  if (sentTo) {
    return (
      <AuthLayout>
        <h1 className="mb-2 text-headline-md font-semibold text-on-surface">Check your email</h1>
        {/* Same message whether or not the address is already known, so nothing can be probed. */}
        <p className="mb-4 text-body-md text-on-surface-variant">
          We sent a link to <strong>{sentTo}</strong>. Open it within an hour to confirm your email
          and choose your password.
        </p>
        <p className="mb-6 text-body-md text-on-surface-variant">
          No email after a few minutes? Check your spam folder. If you already have an account,{' '}
          <Link
            to="/tenant/login"
            className="text-label-md font-medium text-secondary hover:text-primary"
          >
            sign in
          </Link>{' '}
          or reset your password instead.
        </p>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <h1 className="mb-2 text-headline-md font-semibold text-on-surface">
        Create your tenant account
      </h1>
      <p className="mb-6 text-body-md text-on-surface-variant">
        Use the email address your property manager has for you. Once you have confirmed it, they
        link your account to your home and you will see your property, electricity and support
        requests.
      </p>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {formError && (
          <p
            role="alert"
            className="rounded-md bg-error-container px-4 py-3 text-body-md text-on-error-container"
          >
            {formError}
          </p>
        )}
        <Input
          id="signup-full-name"
          label="Full name"
          autoComplete="name"
          placeholder="Thandi Nkosi"
          value={values.fullName}
          onChange={(e) => set('fullName', e.target.value)}
          error={errors.fullName}
          leadingIcon={<User size={18} />}
        />
        <Input
          id="signup-email"
          label="Email address"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@example.co.za"
          value={values.email}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
          leadingIcon={<Mail size={18} />}
        />
        <Input
          id="signup-phone"
          label="Phone number (optional)"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          placeholder="082 441 9082"
          value={values.phone}
          onChange={(e) => set('phone', e.target.value)}
          error={errors.phone}
          leadingIcon={<Phone size={18} />}
        />
        <Button type="submit" loading={submitting} className="w-full">
          Create Account
        </Button>
        <p className="text-center text-body-md text-on-surface-variant">
          Already have an account?{' '}
          <Link
            to="/tenant/login"
            className="text-label-md font-medium text-secondary hover:text-primary"
          >
            Sign In
          </Link>
        </p>
      </form>
    </AuthLayout>
  )
}
