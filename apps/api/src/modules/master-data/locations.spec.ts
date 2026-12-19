import { compareLocation, locationLabel } from './locations';

describe('localização no armazém', () => {
  it('ordena por corredor, rack e nível, com números por ordem natural', () => {
    const l = [
      { id: 'a', aisle: '10', rack: '1', level: '' },
      { id: 'b', aisle: '2', rack: '3', level: '' },
      { id: 'c', aisle: '2', rack: '3', level: 'A' },
      { id: 'd', aisle: '', rack: '', level: '' },
      { id: 'e', aisle: '2', rack: '1', level: '' },
    ];
    expect([...l].sort(compareLocation).map((x) => x.id)).toEqual(['e', 'c', 'b', 'a', 'd']);
  });
  it('texto legível', () => {
    expect(locationLabel({ aisle: '1', rack: '3', level: '' })).toBe('Corredor 1 · Rack 3');
    expect(locationLabel(null)).toBe('');
  });
});
