import { describe, expect, it } from 'vitest'
import { resolveMyList, resolveRuleSource, sourceName } from './data'
import { cleanRandomRule, poolOfRule } from '@/lib/random-block'
import { useLists } from '@/store/lists'
import type { UserList } from '@/lib/lists'

const list = (tags: string[]): UserList => ({ id: 'l1', name: '我的 list', createdAt: 0, nodes: [{ id: 'n1', title: '场景', tags, children: [] }] })
const src = { kind: 'mylist', list: 'l1', node: 'n1' } as const

describe('自建 list 来源在随机区块里是实时的', () => {
  it('list 里加了 tag，下次算池子就有它；规则不存快照', () => {
    useLists.setState({ lists: [list(['cat ears'])] })
    const rule = cleanRandomRule({ kind: 'tag', source: [src], sourceTags: [['old snapshot']], count: [1, 1], popularity: 0 })!
    expect(rule.sourceTags).toEqual([[]])
    expect(poolOfRule(rule, resolveRuleSource)!.tags).toEqual(['cat ears'])
    useLists.setState({ lists: [list(['cat ears', 'fox ears'])] })
    expect(poolOfRule(rule, resolveRuleSource)!.tags).toEqual(['cat ears', 'fox ears'])
  })
  it('删了节点 / 删了整个 list：说法分开，池子里这一项为空', () => {
    useLists.setState({ lists: [{ ...list([]), nodes: [] }] })
    expect(resolveMyList(src)).toBeNull()
    expect(sourceName(src, useLists.getState().lists)).toBe('我的 list（已删除的节点）')
    useLists.setState({ lists: [] })
    expect(sourceName(src, [])).toBe('（已删除的 list）')
  })
})
