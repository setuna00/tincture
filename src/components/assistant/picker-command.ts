import { defaultFilter } from 'cmdk'

// A saved name may equal the translated empty option or a generated suggestion.
const prefix = 'value:'
export const pickerOption = (name: string) => prefix + name

export function pickerCommand(value: string, emptyLabel: string) {
  return {
    defaultValue: value ? pickerOption(value) : emptyLabel,
    filter: (id: string, search: string) => defaultFilter(id.startsWith(prefix) ? id.slice(prefix.length) : id, search),
  }
}
