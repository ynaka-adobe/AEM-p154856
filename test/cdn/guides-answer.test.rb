require 'minitest/autorun'
require 'yaml'

class GuidesAnswerCdnTest < Minitest::Test
  CONFIG = YAML.safe_load(File.read(File.expand_path('../../config-eds/cdn.yaml', __dir__))).fetch('data')

  def test_host_marker_is_stripped_and_replaced_only_for_the_exact_route
    rules = CONFIG.fetch('requestTransformations').fetch('rules')
    strip = rules.find { |rule| rule['name'] == 'strip-guides-answer-host' }
    set = rules.find { |rule| rule['name'] == 'set-guides-answer-host' }
    assert_operator rules.index(strip), :<, rules.index(set)
    assert_equal '*', strip.fetch('when')
    assert_equal [{ 'type' => 'unset', 'reqHeader' => 'x-guides-answer-host' }], strip.fetch('actions')
    assert_equal [
      { 'reqProperty' => 'domain', 'equals' => 'xsc-demo.ynaka-adobe.com' },
      { 'reqProperty' => 'originalPath', 'equals' => '/api/guides-ai/answer' }
    ], set.fetch('when').fetch('allOf')
    assert_equal [{ 'type' => 'set', 'reqHeader' => 'x-guides-answer-host',
                    'value' => { 'reqProperty' => 'domain' } }], set.fetch('actions')
  end

  def test_rate_limits_are_scoped_to_the_same_host_and_path
    rules = CONFIG.fetch('trafficFilters').fetch('rules')
    %w[limit-guides-answer-per-ip limit-guides-answer-total].each do |name|
      rule = rules.find { |item| item['name'] == name }
      assert_equal [
        { 'reqProperty' => 'domain', 'equals' => 'xsc-demo.ynaka-adobe.com' },
        { 'reqProperty' => 'originalPath', 'equals' => '/api/guides-ai/answer' }
      ], rule.fetch('when').fetch('allOf')
      assert_equal 'block', rule.fetch('action')
    end
    assert_equal [{ 'reqProperty' => 'clientIp' }],
                 rules.find { |item| item['name'] == 'limit-guides-answer-per-ip' }.fetch('rateLimit').fetch('groupBy')
    assert_equal [{ 'reqProperty' => 'domain' }],
                 rules.find { |item| item['name'] == 'limit-guides-answer-total' }.fetch('rateLimit').fetch('groupBy')
  end
end
