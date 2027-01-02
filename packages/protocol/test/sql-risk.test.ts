import { expect, test } from 'vitest'
import { classifySqlRisk } from '../src/index.js'

test('classifies a single statement without treating comments, literals or subqueries as filters', () => {
  for (const sql of [
    '  -- note\n DROP /* nested /* text */ */ TABLE t',
    'drop database d',
    'DROP SCHEMA s',
    'TrUnCaTe t',
  ])
    expect(classifySqlRisk(sql).level).toBe('high')
  for (const sql of ['MERGE INTO t', 'ALTER TABLE t', 'DROP INDEX i', 'DELETE FROM t WHERE active'])
    expect(classifySqlRisk(sql)).toEqual({ level: 'moderate', missingWhere: false })
  for (const sql of ['INSERT INTO t VALUES (1)', 'CREATE TABLE t (id int)', 'DROP TABLESPACE t', 'TRUNCATED'])
    expect(classifySqlRisk(sql).level).toBe('low')
  for (const sql of [
    "UPDATE t SET x='WHERE'",
    'delete from t -- WHERE id=1',
    'UPDATE t SET x=(SELECT x FROM s WHERE id=1)',
    'UPDATE t SET x=$tag$where$tag$',
    'DELETE FROM "where"',
    'UPDATE t SET x=1 /* where */',
  ])
    expect(classifySqlRisk(sql)).toEqual({ level: 'moderate', missingWhere: true })
  expect(classifySqlRisk('UPDATE t SET x=1 wHeRe id=2').missingWhere).toBe(false)
})
