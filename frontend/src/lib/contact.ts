/**
 * The client's contact details, for every place that shows them (footers, legal pages, the support link).
 *
 * A value set on the server (client-config.json `settings.contact`, GET /api/client-config/) wins over the one built into the
 * site (clients/<slug>/brand.ts), so a change needs no release. An empty value set on the server hides that line. A server
 * that sets nothing shows exactly what was built in.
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

export function resolveContact(set: ClientConfig['contact'], english: boolean, builtIn: BuiltIn = BRAND.contact): Contact {
  const whatsapp = real(set?.whatsapp ?? builtIn.whatsapp)
  // an address set on the server never stands beside the other language's old one
  const address = set?.address ?? builtIn.address
  const addressEn = set?.address_en ?? (set?.address === undefined ? builtIn.addressEn : undefined)
  return {
    phone: real(set?.phone ?? builtIn.phone),
    email: real(set?.email ?? builtIn.email),
    address: real(english ? addressEn || address : address),
    whatsapp,
    whatsappUrl: whatsapp && `https://wa.me/${whatsapp.replace(/\D/g, '')}`,
  }
}

/** Follows the server's answer and the language. */
export function useContact(): Contact {
  const { data } = useClientConfigQuery()
  return resolveContact(data?.contact, currentLanguage() === 'en')
}
