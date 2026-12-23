// Public fictional profile catalog. These universal demo codes are NOT credentials
// for any real user, and must never be used outside loopback synthetic QA.
export const TOTEM_FIXTURE_PEOPLE=[
 {id:'qa-1001',name:'Persona QA 01',code:'QA-1001'},
 {id:'qa-1002',name:'Persona QA 02',code:'QA-1002'}
] as const
export type TotemFixtureId=typeof TOTEM_FIXTURE_PEOPLE[number]['id']
