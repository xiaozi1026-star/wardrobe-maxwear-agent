"""Assemble cached aggregates only. Never import the blind scorer or read questions."""
import json
from pathlib import Path
from v09_source import CACHE, dump

def read(name):
    return json.loads((CACHE / (name + '.json')).read_text('utf8'))


if __name__ == '__main__':
    assert (CACHE / 'blind.lock').read_text() == 'scored'
    valid, test = read('valid-result'), read('test-result')
    assert valid.pop('fingerprint') == test['fingerprint']
    cities = read('cities')
    if (CACHE / 'cities-first.json').exists():
        cities['initialTiming'] = read('cities-first')['fourItems']
    summary = {
        'version': '0.9.0-experimental',
        'decision': 'KEEP_EXPERIMENTAL',
        'reason': 'Positive paired diagnostic deltas, no demonstrated incremental willingness to wear, no creator metadata or verified production rights.',
        'human20': 'UNVERIFIED',
        'photoValidation': 'UNVERIFIED; auxiliary field masking only',
        'creatorIsolation': 'UNVERIFIED',
        'source': 'v09_source_audit.json',
        'split': 'v09_split_audit.json',
        'train': read('train_log'),
        'valid': valid,
        'blindRuns': 1,
        'estimatesOrder': ['point', 'pairedClusterCI95Low', 'pairedClusterCI95High'],
        'test': test,
        'wardrobe': cities,
        'english': read('english') if (CACHE / 'english.json').exists() else None,
        'top3': '../docs/agent-logs/v09_city_top3.md',
    }
    dump(Path('eval/v09_ablation_report.json'), summary)
