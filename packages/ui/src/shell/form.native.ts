import type { UploadFields } from '@scherff/client'

export const uploadForm = (fields: UploadFields): FormData => {
  const form = new FormData()
  form.append('file', fields.file as unknown as Blob)
  return form
}
