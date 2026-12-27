import assert from 'node:assert/strict'
import { test } from 'node:test'
import { roleFromLookup, roleLabel } from './role.ts'

test('a role is shown by its name', () => {
  const role = roleFromLookup({ data: { roles: { name: 'quality_assurance' } }, error: null })
  assert.deepEqual(role, { status: 'role', name: 'quality_assurance' })
  assert.equal(roleLabel(role), 'Quality Assurance')
  assert.equal(roleLabel(roleFromLookup({ data: { roles: [{ name: 'viewer' }] }, error: null })), 'Viewer')
})

// Regression: until Phase 2B a signed-in user without a role in Access was
// shown as "Viewer" (getCurrentUser fell back to 'viewer').
test('a signed-in user without a role is not a viewer', () => {
  const role = roleFromLookup({ data: null, error: null })
  assert.deepEqual(role, { status: 'none' })
  assert.equal(roleLabel(role), 'Sin rol asignado')
  assert.doesNotMatch(roleLabel(role), /viewer/i)
})

test('a failed lookup is neither a role nor "no role"', () => {
  for (const result of [
    { data: null, error: { code: 'PGRST301', message: 'JWT expired' } },
    { data: { roles: null }, error: null },
    { data: { roles: [] }, error: null },
    { data: { roles: [{ name: 'admin' }, { name: 'viewer' }] }, error: null },
    { data: { roles: { name: '' } }, error: null },
  ]) {
    const role = roleFromLookup(result)
    assert.deepEqual(role, { status: 'unavailable' }, JSON.stringify(result))
    assert.equal(roleLabel(role), 'Rol no disponible')
  }
})

test('signed out has its own label', () => {
  assert.equal(roleLabel({ status: 'signed-out' }), 'Sin sesión')
})
