import { Trash2 } from 'lucide-react'
import { ValueInput } from './components'
import { filterField, needsFilterValue, operators, operatorOptions } from './model'
import type { Field, Filter, Operator, Workspace } from './model'

export function FilterRows({ filters, fields, workspace, change }: {
  filters: Filter[]; fields: Field[]; workspace: Workspace; change: (filters: Filter[]) => void
}) {
  const setFilter = (index: number, filter: Filter) => change(filters.map((item, position) => position === index ? filter : item))
  return filters.map((filter, index) => {
    const field = fields.find(item => item.id === filter.fieldId)
    if (!field) return null
    return <div className="rule-row" key={index}>
      <select aria-label="Поле фільтра" value={field.id} onChange={event => setFilter(index, { fieldId: event.target.value, operator: 'notEmpty' })}>
        {fields.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select aria-label="Оператор фільтра" value={filter.operator} onChange={event => {
        const operator = event.target.value as Operator
        const value = field.type === 'boolean' && needsFilterValue(operator) ? false : null
        setFilter(index, { ...filter, operator, value })
      }}>
        {operatorOptions(field.type).map(op => <option key={op} value={op}>{operators[op]}</option>)}
      </select>
      {needsFilterValue(filter.operator) && <ValueInput field={{ ...filterField(field, filter.operator), required: true }}
        workspace={workspace} value={filter.value} onChange={value => setFilter(index, { ...filter, value })} />}
      <button type="button" className="button icon ghost danger" aria-label="Прибрати умову"
        onClick={() => change(filters.filter((_, position) => position !== index))}><Trash2 size={16} /></button>
    </div>
  })
}
