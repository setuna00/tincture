import { describe, expect, it } from 'vitest'
import { AgentRuleError, ruleForAgent, ruleFromAgent, type AgentRuleArgs, type AgentRuleEnv } from './agent-random'
import { defaultRule } from './random-block'

const env: AgentRuleEnv = {
  snapshot: (s) => (s.kind === 'list' && s.path === '服装/上衣' ? ['shirt', 'hoodie'] : s.kind === 'work' && s.work === 'sousou no frieren' ? ['frieren', 'fern'] : null),
  myList: (list, node) => (list !== 'l1' ? 'no-list' : !node || node === 'n1' ? 'ok' : 'no-node'),
  collection: (ref) => (ref === 'c1' || ref === '厚涂' ? 'c1' : null),
  genders: [{ gender: 'male', name: '伪娘', tags: ['otoko no ko'] }],
}
const make = (a: AgentRuleArgs) => ruleFromAgent(a, env).rule
const err = (a: AgentRuleArgs, base?: Parameters<typeof ruleFromAgent>[2]) => {
  try {
    ruleFromAgent(a, env, base)
  } catch (e) {
    expect(e).toBeInstanceOf(AgentRuleError)
    return (e as Error).message
  }
  throw new Error('expected an error')
}

describe('AI 代理插入随机区块：参数 → 规则', () => {
  it('只给种类 = 界面插入时的默认规则（画师 / 角色）；tag 种类没有范围就出错', () => {
    expect(make({ kind: 'artist' })).toEqual(defaultRule('artist'))
    expect(make({ kind: 'character' })).toEqual(defaultRule('char'))
    expect(err({ kind: 'tag' })).toMatch(/needs `sources` or `picked`/)
    expect(err({ kind: 'cat' })).toMatch(/`kind` must be/)
  })
  it('画师库：按作品数用 minCount、按人气用 top，只收界面上的档位；不写 = 代表作人气前 1000', () => {
    expect(make({ kind: 'artist', sources: [{ kind: 'artists', by: 'hit', top: 500 }] }).source).toEqual([{ kind: 'artists', by: 'hit', top: 500 }])
    expect(make({ kind: 'artist', sources: [{ kind: 'artists', minCount: 100 }] }).source).toEqual([{ kind: 'artists', minCount: 100 }])
    expect(make({ kind: 'artist', sources: [{ kind: 'artists', by: 'count' }] }).source).toEqual([{ kind: 'artists', minCount: 1000 }])
    expect(make({ kind: 'artist', sources: [{ kind: 'artists' }] }).source).toEqual([{ kind: 'artists', by: 'rep', top: 1000 }])
    expect(err({ kind: 'artist', sources: [{ kind: 'artists', by: 'rep', top: 300 }] })).toMatch(/top.*0, 500, 1000, 2000/)
    expect(err({ kind: 'artist', sources: [{ kind: 'artists', by: 'rep', minCount: 100 }] })).toMatch(/takes `top`/)
    expect(err({ kind: 'artist', sources: [{ kind: 'artists' }, { kind: 'artists', minCount: 0 }] })).toMatch(/Only one artist library/)
    expect(err({ kind: 'artist', sources: [{ kind: 'list', list: 'a', path: '服装/上衣' }] })).toMatch(/Artist random sources/)
  })
  it('画师库合集按 id 或名字；分类存快照、自建 list 实时（快照空）；找不到的出错', () => {
    const r = make({ kind: 'artist', sources: [{ kind: 'artistColl', coll: '厚涂' }], picked: ['artist:wlop', 'wlop', ' '] })
    expect(r.source).toEqual([{ kind: 'artistColl', coll: 'c1' }])
    expect(r.picked).toEqual(['wlop'])
    expect(err({ kind: 'artist', sources: [{ kind: 'artistColl', coll: 'x' }] })).toMatch(/list_lists shows artist_collections/)
    const t = make({ kind: 'tag', sources: [{ kind: 'list', list: 'a', path: ' 服装 / 上衣 ' }, { kind: 'mylist', list: 'l1', node: 'n1' }] })
    expect(t.source).toEqual([{ kind: 'list', list: 'a', path: '服装/上衣', minCount: 1000 }, { kind: 'mylist', list: 'l1', node: 'n1' }])
    expect(t.sourceTags).toEqual([['shirt', 'hoodie'], []])
    expect(make({ kind: 'tag', sources: [{ kind: 'mylist', list: 'l1' }] }).source).toEqual([{ kind: 'mylist', list: 'l1', node: '' }])
    expect(err({ kind: 'tag', sources: [{ kind: 'list', list: 'a', path: '没有' }] })).toMatch(/browse_categories/)
    expect(err({ kind: 'tag', sources: [{ kind: 'mylist', list: 'l2' }] })).toMatch(/list_lists/)
    expect(err({ kind: 'tag', sources: [{ kind: 'mylist', list: 'l1', node: 'n9' }] })).toMatch(/read_list/)
    expect(make({ kind: 'tag', picked: ['thin eyebrows'] }).picked).toEqual(['thin eyebrows'])
  })
  it('角色：works = 面板的「作品」、性别含开着的扩展性别；抽几个只能 1；不适用的字段出错', () => {
    const r = make({ kind: 'character', works: ['sousou no frieren'], genders: ['female', '伪娘', 'female'] })
    expect(r.source).toEqual([{ kind: 'work', work: 'sousou no frieren', minCount: 0 }])
    expect(r.sourceTags).toEqual([['frieren', 'fern']])
    expect(r.genders).toEqual(['female', { gender: 'male', name: '伪娘', tags: ['otoko no ko'] }])
    expect(err({ kind: 'character', works: ['nothing'] })).toMatch(/No characters of the work/)
    expect(err({ kind: 'character', genders: ['futa'] })).toMatch(/canon, female, male, other or one of: 伪娘/)
    expect(err({ kind: 'character', count: 2 })).toMatch(/always draws 1/)
    expect(err({ kind: 'character', picked: ['fern'] })).toMatch(/does not apply to character/)
    expect(err({ kind: 'tag', picked: ['x'], weight: 'main' })).toMatch(/does not apply to tag/)
  })
  it('抽几个、抽法、权重：超范围出错不夹，按步长取整；范围两头排好', () => {
    const r = make({ kind: 'artist', count: [4, 2], popularity: 0.333, weight: 'rand', weight_main: 1.42, weight_rest: 0.32, weight_range: [1.5, 0.6] })
    expect(r.count).toEqual([2, 4])
    expect(r.popularity).toBe(0.33)
    expect(r.weight).toBe('rand')
    expect(r.weightMain).toBe(1.4)
    expect(r.weightRest).toBe(0.3)
    expect(r.weightRange).toEqual([0.6, 1.5])
    expect(err({ kind: 'artist', popularity: 1.5 })).toMatch(/between -1 and 1/)
    expect(err({ kind: 'artist', weight_main: 3 })).toMatch(/between 0.1 and 2/)
    expect(err({ kind: 'artist', count: -1 })).toMatch(/whole number/)
    expect(err({ kind: 'artist', count: 1.5 })).toMatch(/whole number/)
  })
})

describe('AI 代理改已有随机区块的规则', () => {
  const base = { ...defaultRule('artist'), locked: ['wlop'] }
  it('只改给了的字段，其余（锁）留着；分出要怎么重抽', () => {
    const r = ruleFromAgent({ count: 5 }, env, base)
    expect(r.rule).toEqual({ ...base, count: [5, 5] })
    expect(r.change).toEqual({ scope: false, count: true, weight: false, genders: false })
    expect(ruleFromAgent({ popularity: 0.5 }, env, base).change).toEqual({ scope: false, count: false, weight: false, genders: false })
    expect(ruleFromAgent({ sources: [{ kind: 'artists', minCount: 500 }], weight: 'main' }, env, base).change).toEqual({ scope: true, count: false, weight: true, genders: false })
    expect(ruleFromAgent({ picked: [] }, env, { ...base, picked: ['a'] }).rule.picked).toBeUndefined()
  })
  it('种类不能改；拿掉全部范围出错', () => {
    expect(err({ kind: 'tag' }, base)).toMatch(/kind cannot change/)
    expect(ruleFromAgent({ kind: 'artist', count: 1 }, env, base).rule.count).toEqual([1, 1])
    expect(err({ sources: [] }, base)).toMatch(/needs `sources` or `picked`/)
  })
})

describe('规则 → 代理读到的写法', () => {
  it('和插入的参数同一个写法，读回去再插得到同一份规则', () => {
    const args: AgentRuleArgs[] = [
      { kind: 'artist', sources: [{ kind: 'artists', minCount: 500 }, { kind: 'artistColl', coll: 'c1' }], picked: ['wlop'], exclude: ['ciloranko'], count: [1, 3], popularity: 0.2, weight: 'main', weight_main: 1.25 },
      { kind: 'artist', weight_rest: 0.3, weight_range: [0.8, 1.2] },
      { kind: 'tag', sources: [{ kind: 'list', list: 'a', path: '服装/上衣' }, { kind: 'mylist', list: 'l1', node: 'n1' }], count: 2 },
      { kind: 'character', works: ['sousou no frieren'], genders: ['canon', '伪娘'] },
      { kind: 'character' },
    ]
    for (const a of args) {
      const rule = make(a)
      const out = ruleForAgent(rule)
      expect(make(JSON.parse(JSON.stringify(out)) as AgentRuleArgs)).toEqual(rule)
    }
    expect(ruleForAgent(make(args[0]))).toEqual({
      kind: 'artist',
      count: [1, 3],
      popularity: 0.2,
      sources: [{ kind: 'artists', by: 'count', minCount: 500 }, { kind: 'artistColl', coll: 'c1' }],
      picked: ['wlop'],
      exclude: ['ciloranko'],
      weight: 'main',
      weight_main: 1.25,
    })
  })
})
