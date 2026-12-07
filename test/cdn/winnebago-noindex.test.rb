require 'minitest/autorun'
require 'yaml'
require 'open3'

class WinnebagoNoindexCdnTest < Minitest::Test
  ROOT = File.expand_path('../..', __dir__)

  def test_indexing_header_covers_exact_host_without_path_method_or_status_restrictions
    current = YAML.safe_load(File.read(File.join(ROOT, 'config-eds/cdn.yaml')))
    rules = current.fetch('data').fetch('responseTransformations').fetch('rules')
    matches = rules.select { |rule| rule['name'] == 'noindex-winnebago' }
    assert_equal 1, matches.length
    assert_equal(
      { 'reqProperty' => 'domain', 'equals' => 'winnebago.xsc.demo.adobe.com' },
      matches.first.fetch('when')
    )
    assert_equal(
      [{ 'type' => 'set', 'respHeader' => 'X-Robots-Tag', 'value' => 'noindex, nofollow' }],
      matches.first.fetch('actions')
    )
    rules.reject! { |rule| rule['name'] == 'noindex-winnebago' }
    original, status = Open3.capture2('git', 'show', '3592d8f:config-eds/cdn.yaml', chdir: ROOT)
    assert status.success?
    assert_equal YAML.safe_load(original), current
  end
end
