import type { UploadFields } from '@scherff/client'

export const uploadForm = (fields: UploadFields): FormData => {
  const form = new FormData()
  form.append('conversation', fields.conversation)
  form.append('file', fields.file as unknown as Blob)
  if (fields.caption !== undefined && fields.caption !== '') form.append('caption', fields.caption)
  form.append('image', String(fields.image))
  return form
}
