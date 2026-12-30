/**
 * The client's contact details, for every place that shows them (footers, legal pages, the support link).
 *
 * A value set on the server (client-config.json `settings.contact`, GET /api/client-config/) wins over the one built into the
 * site (clients/<slug>/brand.ts), so a change needs no release. A line that is empty or still a placeholder is undefined, and
 * is not shown: an invented number could be a stranger's.
 */
import { BRAND } from '@client/brand'
import { currentLanguage } from '@/i18n'
import { useClientConfigQuery, type ClientConfig } from '@/services/configApi'

export interface Contact {
  phone?: string
  email?: string
  address?: string
  whatsapp?: string
  whatsappUrl?: string
}

type BuiltIn = { phone: string; email: string; address: string; addressEn?: string; whatsapp?: string }

const real = (value: string | undefined) => value?.trim() || undefined
/** a number that ends in eight zeros, as in the client template: nobody's */
const realPhone = (value: string | undefined) => (/0{8}$/.test((value ?? '').replace(/\D/g, '')) ? undefined : real(value))
const realEmail = (value: string | undefined) => (/@example\.(com|org|net)$/i.test((value ?? '').trim()) ? undefined : real(value))

export function resolveContact(set: ClientConfig['contact'], english: boolean, builtIn: BuiltIn = BRAND.contact): Contact {
  const whatsapp = realPhone(set?.whatsapp ?? builtIn.whatsapp)
  // an address set on the server never stands beside the other language's old one
  const address = set?.address ?? builtIn.address
  const addressEn = set?.address_en ?? (set?.address === undefined ? builtIn.addressEn : undefined)
  return {
    phone: realPhone(set?.phone ?? builtIn.phone),
    email: realEmail(set?.email ?? builtIn.email),
    address: real(english ? addressEn || address : address),
    whatsapp,
    whatsappUrl: whatsapp && `https://wa.me/${whatsapp.replace(/\D/g, '')}`,
  }
}

/** Follows the server's answer and the language. `builtIn`: another brand than this build's (the wizard's preview). */
export function useContact(builtIn: BuiltIn = BRAND.contact): Contact {
  const { data } = useClientConfigQuery()
  return resolveContact(data?.contact, currentLanguage() === 'en', builtIn)
}
