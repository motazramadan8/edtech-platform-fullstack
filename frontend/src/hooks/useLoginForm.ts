import { useState } from 'react'
import type { UserRole } from '@/types/index'

export function useLoginForm() {
  const [userType, setUserType] = useState<UserRole>('student')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    // TODO: connect to backend
    console.log({ userType, phone, password })
  }

  return {
    userType,
    setUserType,
    phone,
    setPhone,
    password,
    setPassword,
    handleSubmit,
  }
}
