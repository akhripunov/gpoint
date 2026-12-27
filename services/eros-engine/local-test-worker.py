#!/usr/bin/env python3
"""Disposable deterministic GPOINT worker for local Eros acceptance only."""

import json
import os
import re
import signal
import sys
import time
from pathlib import Path

repo = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(repo / 'services/agata/worker'))

if os.environ.get('GPOINT_EROS_WORKER_LOCAL_TEST') != 'true':
    raise SystemExit('local_test_mode_required')
if os.environ.get('GPOINT_EROS_WORKER_URL') != 'http://127.0.0.1:3000/gpoint-worker':
    raise SystemExit('isolated_test_gateway_mismatch')

import gpoint_mac_worker as worker

def deterministic_inference(job, **_kwargs):
    request = job.get('request', {})
    purpose = job.get('purpose')
    messages = request.get('messages', []) if isinstance(request, dict) else []
    content = '\n'.join(
        item.get('content', '') for item in messages
        if isinstance(item, dict) and isinstance(item.get('content'), str)
    )
    if 'SYNTH_VIEW_EXTRACTION_RESULT' in content:
        ops = []
        if '[1]' in content and 'SYNTH_VIEW_SOURCE I prefer concise replies' in content:
            ops.append({'op': 'add', 'category': 'taste', 'statement': 'Prefers concise replies',
                        'strength': 'stated', 'lines': [1]})
        return json.dumps({'ops': ops}, separators=(',', ':'))
    if 'SYNTHETIC_DREAMING_SCAN_RESULT' in content:
        memories = []
        if 'SYNTH_CITY_ZEPHYRBAY' in content:
            memories.append({
                'content': 'SYNTH_CITY_ZEPHYRBAY',
                'category': 'fact',
                'domain': 'location_culture',
                'confidence': 1.0,
            })
        old_meeting = 'SYNTH_OLD_2026-10-22_18:40'
        current_meeting = 'SYNTH_CURRENT_2026-10-23_19:15'
        if old_meeting in content and current_meeting in content:
            memories.append({
                'content': f'{old_meeting} (historical); {current_meeting} (current)',
                'category': 'event',
                'domain': 'lifestyle',
                'confidence': 1.0,
            })
        print(json.dumps({
            'event': 'LOCAL_TEST_DREAMING_SCAN',
            'candidate_count': len(memories),
        }, separators=(',', ':')), flush=True)
        return json.dumps({'memories': memories, 'episode': '', 'journal': []}, separators=(',', ':'))
    user_messages = [
        item for item in messages
        if isinstance(item, dict) and item.get('role') == 'user'
    ]
    last_user_content = user_messages[-1].get('content') if user_messages else None
    if purpose == 'eros_chat_completion' and isinstance(last_user_content, str) and 'SYNTH_VIEW_PROBE' in last_user_content:
        systems = '\n'.join(item['content'] for item in messages
                            if isinstance(item, dict) and item.get('role') == 'system'
                            and isinstance(item.get('content'), str))
        history = '\n'.join(item.get('content', '') for item in messages
                            if isinstance(item, dict) and item.get('role') in {'user', 'assistant'}
                            and isinstance(item.get('content'), str))
        profile = re.search(r'(?ms)^\[user_profile\]\n(.*?)(?=^\[[a-z_]+\]|\Z)', systems)
        ok = bool(profile and '他的观念' in profile.group(1) and 'Prefers concise replies' in profile.group(1)
                  and 'SYNTH_VIEW_SOURCE' not in history)
        return 'SYNTH_VIEW_CONTEXT_CONFIRMED' if ok else 'SYNTH_VIEW_CONTEXT_MISSING'
    if purpose == 'eros_chat_completion' and isinstance(last_user_content, str) and (
        'SYNTH_RECALL_PROBE' in last_user_content or 'SYNTH_EARLY_RECALL_PROBE' in last_user_content
    ):
        systems = '\n'.join(
            item['content'] for item in messages
            if isinstance(item, dict) and item.get('role') == 'system'
            and isinstance(item.get('content'), str)
        )
        # Only the native memory sections count. Other prompt sections and
        # recent dialogue must not supply the answer.
        sections = re.findall(
            r'(?ms)^\[(user_profile|relationship_memories)\]\n(.*?)(?=^\[[a-z_]+\]|\Z)',
            systems,
        )
        profile_context = '\n'.join(body for name, body in sections if name == 'user_profile')
        relationship_context = '\n'.join(body for name, body in sections if name == 'relationship_memories')
        # Eros 3.3.2 defaults to three rows, including the driving user.
        # Inspect the entire actual provider history for source leakage.
        recent_history = [
            item for item in messages
            if isinstance(item, dict) and item.get('role') in {'user', 'assistant'}
        ]
        recent_content = '\n'.join(
            item.get('content', '') for item in recent_history
            if isinstance(item.get('content'), str)
        )
        previous_exchange = [item.get('role') for item in recent_history[-3:]] == ['user', 'assistant', 'user']
        facts = {
            'city': 'SYNTH_CITY_ZEPHYRBAY',
            'old_meeting': 'SYNTH_OLD_2026-10-22_18:40',
            'current_meeting': 'SYNTH_CURRENT_2026-10-23_19:15',
        }
        if isinstance(last_user_content, str) and 'SYNTH_EARLY_RECALL_PROBE' in last_user_content:
            evidence = {
                'private_situation_present': facts['city'] in relationship_context,
                'shared_meetings_withheld': all(facts[k] not in profile_context and facts[k] not in relationship_context for k in ('old_meeting', 'current_meeting')),
                'source_absent_from_recent_history': all(marker not in recent_content for marker in facts.values()),
                'history_window_present': previous_exchange,
            }
            print(json.dumps({'event': 'LOCAL_TEST_EARLY_RECALL_CONTEXT', **evidence}, separators=(',', ':')), flush=True)
            return 'SYNTH_EARLY_RECALL_RESTRICTED' if all(evidence.values()) else 'SYNTH_EARLY_RECALL_MISMATCH'
        evidence = {
            f'{name}_durable_memory_section_present': marker in (relationship_context if name == 'city' else profile_context)
            for name, marker in facts.items()
        }
        evidence.update({
            f'{name}_absent_from_recent_history': marker not in recent_content
            for name, marker in facts.items()
        })
        last_user_is_recall_probe = (
            isinstance(last_user_content, str) and 'SYNTH_RECALL_PROBE' in last_user_content
        )
        print(json.dumps({
            'event': 'LOCAL_TEST_PROVIDER_CONTEXT',
            'message_count': len(messages),
            'recent_history_count': len(recent_history),
            'user_message_count': len(user_messages),
            'last_user_is_recall_probe': last_user_is_recall_probe,
            'previous_exchange_present': previous_exchange,
            **evidence,
        }, separators=(',', ':')), flush=True)
        if last_user_is_recall_probe and previous_exchange and all(evidence.values()):
            return 'SYNTH_RECALL_CONFIRMED city=ZephyrBay meeting=2026-10-23_19:15 history=2026-10-22_18:40'
        return 'SYNTH_RECALL_MISSING'
    # Keep the unrelated topic-switch replies distinct. A constant reply is
    # now retained by English Noise Cancellation and then all of its repeated
    # copies are removed by native Echo Cancellation, artificially shrinking
    # the provider history below the recall probe's minimum window.
    if purpose == 'eros_chat_completion':
        user_messages = [
            item for item in messages
            if isinstance(item, dict) and item.get('role') == 'user'
        ]
        latest = user_messages[-1].get('content') if user_messages else None
        if isinstance(latest, str):
            topic = re.match(r'^Topic switch (1[0-3]|[1-9]): ', latest)
            if topic:
                return f'DETERMINISTIC_LOCAL_E2E_REPLY_TOPIC_{topic.group(1)}'
    return 'DETERMINISTIC_LOCAL_E2E_REPLY'


worker.run_inference = deterministic_inference

stopped = False


def stop(_signal, _frame):
    global stopped
    stopped = True


signal.signal(signal.SIGINT, stop)
signal.signal(signal.SIGTERM, stop)
idle_seconds = int(os.environ.get('EROS_TEST_WORKER_IDLE_SECONDS', '30'))
if not 1 <= idle_seconds <= 60:
    raise SystemExit('local_test_idle_timeout_invalid')
last_success = None
completed = 0
deadline = time.monotonic() + 300

while not stopped and time.monotonic() < deadline:
    try:
        if worker.process_one('GPOINT'):
            completed += 1
            last_success = time.monotonic()
            print(f'LOCAL_TEST_WORKER_COMPLETED=1 index={completed}', flush=True)
    except worker.TransientNetworkError:
        pass
    if last_success is not None and time.monotonic() - last_success >= idle_seconds:
        break
    time.sleep(0.5)
if not stopped and time.monotonic() >= deadline:
    raise SystemExit('local_test_worker_job_timeout')

if completed == 0:
    raise SystemExit('local_test_worker_no_jobs')
