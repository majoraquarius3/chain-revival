import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
import publish

V = '0.22.16-beta'
S = 'a' * 40
URL = f'https://github.com/{publish.REPO}/releases/download/v{V}/ChainRevival-{V}.zip'
ASSET = {'name': f'ChainRevival-{V}.zip', 'state': 'uploaded', 'size': 123, 'browser_download_url': URL}
RELEASE = {'tag_name': 'v' + V, 'draft': False, 'prerelease': True, 'assets': [ASSET], 'published_at': '2027-01-01T00:00:00Z'}

class ReleaseTests(unittest.TestCase):
    def test_version_order_and_validation(self):
        self.assertGreater(publish.version_key(V), publish.version_key('0.22.15-beta'))
        self.assertGreater(publish.version_key('0.22.16'), publish.version_key(V))
        self.assertGreater(publish.version_key('0.22.16-beta.10'), publish.version_key('0.22.16-beta.2'))
        with self.assertRaises(ValueError): publish.validate('v0.22.16-beta', S)
        with self.assertRaises(ValueError): publish.validate(V, 'not-a-sha')

    def test_feed_blocks_downgrade(self):
        with patch.object(publish, 'site_settings', return_value={'game_version': '0.22.17-beta'}):
            with self.assertRaisesRegex(RuntimeError, 'downgrade'): publish.check_feed(V, RELEASE)

    def test_equal_version_must_match_asset(self):
        with patch.object(publish,'site_settings',return_value={'game_version': V, 'download_url': URL}):
            publish.check_feed(V, RELEASE)
        with patch.object(publish,'site_settings',return_value={'game_version': V,'download_url':'wrong'}):
            with self.assertRaisesRegex(RuntimeError,'different release'): publish.check_feed(V, RELEASE)

    def test_tag_collision(self):
        with patch.object(publish,'github',return_value={'object': {'type':'commit','sha':'b'*40}}):
            with self.assertRaisesRegex(RuntimeError,'different'): publish.release_metadata(V,S)

    def test_matching_tag(self):
        with patch.object(publish,'github',side_effect=[{'object': {'type':'commit','sha':S}}, RELEASE]):
            self.assertEqual(publish.release_metadata(V,S), RELEASE)

    def test_wrong_asset(self):
        with self.assertRaises(RuntimeError): publish.release_asset(V, {'assets':[dict(ASSET,browser_download_url='https://example.org')]})

    def test_zip_validates_manifest_and_magic(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / ASSET['name']
            with zipfile.ZipFile(f,'w') as z:
                z.writestr('ChainRevival.exe',b'MZxx'); z.writestr('ChainRevival.pck',b'GDPCxx')
                z.writestr('release-info.json',json.dumps({'version':V,'sha':S}))
            publish.verify_zip(f,V,S)
            with self.assertRaises(RuntimeError): publish.verify_zip(f,V,'b'*40)

    def test_preflight_no_non_main_production(self):
        with patch.dict(publish.os.environ, {'GITHUB_REPOSITORY':publish.REPO,'GITHUB_REF':'refs/heads/feature'}):
            with self.assertRaisesRegex(RuntimeError,'restricted'): publish.preflight(V,S)

    def test_publication_retry_is_noop(self):
        values = {'game_version': V, 'download_url': URL, 'game_release':{
            'version': V, 'downloadUrl': URL, 'publishedAt': RELEASE['published_at']}}
        with patch.object(publish,'preflight',return_value=RELEASE), \
             patch.object(publish,'verify_zip'), patch.object(publish,'gh') as gh, \
             patch.object(publish,'verify_published_asset',return_value=ASSET), \
             patch.object(publish,'check_feed',return_value=values), patch.object(publish,'site_settings') as site:
            publish.promote(V,S,Path(ASSET['name']))
            gh.assert_not_called(); site.assert_not_called()

    def test_no_feed_promotion_if_asset_fails(self):
        with patch.object(publish,'preflight',return_value=RELEASE), \
             patch.object(publish,'verify_zip'), patch.object(publish,'gh') as gh, \
             patch.object(publish,'verify_published_asset',side_effect=RuntimeError('invalid zip')), \
             patch.object(publish,'site_settings') as site:
            with self.assertRaisesRegex(RuntimeError,'invalid zip'): publish.promote(V,S,Path(ASSET['name']))
            gh.assert_not_called(); site.assert_not_called()

    def test_new_release_promotes_only_verified_download(self):
        values = {'game_version': V, 'download_url': URL, 'game_release':{
            'version': V, 'downloadUrl': URL, 'publishedAt': RELEASE['published_at']}}
        empty = dict(RELEASE, assets=[])
        with patch.object(publish,'preflight',return_value=None), patch.object(publish,'verify_zip'), \
             patch.object(publish,'gh') as gh, patch.object(publish,'release_metadata',side_effect=[empty, RELEASE]), \
             patch.object(publish,'verify_published_asset',return_value=ASSET) as verified, \
             patch.object(publish,'check_feed',return_value={'game_version':'0.22.15-beta'}), \
             patch.object(publish,'site_settings',side_effect=[values,values]) as site:
            publish.promote(V,S,Path(ASSET['name']))
            self.assertEqual(gh.call_count, 2)
            self.assertNotIn('--clobber',gh.call_args.args)
            verified.assert_called_once()
            self.assertEqual({r['key']:r['value'] for r in site.call_args_list[0].args[0]}, values)

if __name__ == '__main__': unittest.main()
