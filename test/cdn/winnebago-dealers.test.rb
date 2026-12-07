require 'minitest/autorun'
require 'yaml'
require 'open3'

class WinnebagoDealersCdnTest < Minitest::Test
  ROOT = File.expand_path('../..', __dir__)
  CONFIG = YAML.safe_load(File.read(File.join(ROOT, 'config-eds/cdn.yaml'))).fetch('data')
  HOST = 'winnebago.xsc.demo.adobe.com'
  PATH = '/winnebago/dealers.json'
  BASE = 'feacc63'
  CONDITION = [
    { 'reqProperty' => 'domain', 'equals' => HOST },
    { 'reqProperty' => 'originalPath', 'equals' => PATH }
  ]

  def test_exact_route_uses_existing_secret_free_runtime_and_bypasses_cache
    route = CONFIG.fetch('originSelectors').fetch('rules').find { |r| r['name'] == 'route-winnebago-dealers' }
    assert_equal({ 'allOf' => CONDITION }, route.fetch('when'))
    assert_equal(
      { 'type' => 'selectAemOrigin', 'originName' => 'edgefunction-visitor-profile', 'skipCache' => true },
      route.fetch('action')
    )
    response = CONFIG.fetch('responseTransformations').fetch('rules')
                     .find { |r| r['name'] == 'no-store-winnebago-dealers' }
    assert_equal route.fetch('when'), response.fetch('when')
    assert_equal(
      [
        { 'type' => 'set', 'respHeader' => 'Cache-Control', 'value' => 'private, no-store' },
        { 'type' => 'set', 'respHeader' => 'Surrogate-Control', 'value' => 'no-store' },
        { 'type' => 'set', 'respHeader' => 'CDN-Cache-Control', 'value' => 'no-store' }
      ],
      response.fetch('actions')
    )
  end

  def test_marker_is_removed_globally_then_set_only_from_exact_platform_domain_and_path
    rules = CONFIG.fetch('requestTransformations').fetch('rules')
    strip = rules.find { |r| r['name'] == 'strip-winnebago-dealers-host' }
    set = rules.find { |r| r['name'] == 'set-winnebago-dealers-host' }
    assert_operator rules.index(strip), :<, rules.index(set)
    assert_equal '*', strip.fetch('when')
    assert_equal [{ 'type' => 'unset', 'reqHeader' => 'x-winnebago-dealers-host' }], strip.fetch('actions')
    assert_equal({ 'allOf' => CONDITION }, set.fetch('when'))
    assert_equal(
      [{ 'type' => 'set', 'reqHeader' => 'x-winnebago-dealers-host', 'value' => { 'reqProperty' => 'domain' } }],
      set.fetch('actions')
    )
  end

  def test_existing_inventory_parker_and_all_other_cdn_rules_and_secrets_are_preserved
    original, status = Open3.capture2('git', 'show', "#{BASE}:config-eds/cdn.yaml", chdir: ROOT)
    assert status.success?
    current = YAML.safe_load(File.read(File.join(ROOT, 'config-eds/cdn.yaml')))
    {
      'originSelectors' => ['route-winnebago-dealers'],
      'requestTransformations' => ['strip-winnebago-dealers-host', 'set-winnebago-dealers-host'],
      'responseTransformations' => ['no-store-winnebago-dealers', 'noindex-winnebago']
    }.each do |section, names|
      current.fetch('data').fetch(section).fetch('rules').reject! { |r| names.include?(r['name']) }
    end
    assert_equal YAML.safe_load(original), current
    declarations, status = Open3.capture2('git', 'show', "#{BASE}:config-eds/edgeFunctions.yaml", chdir: ROOT)
    assert status.success?
    assert_equal declarations, File.read(File.join(ROOT, 'config-eds/edgeFunctions.yaml'))
    assert_operator File.size(File.join(ROOT, 'config-eds/cdn.yaml')), :<, 100_000
  end
end
