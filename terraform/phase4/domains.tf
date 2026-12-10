variable "enable_custom_domains" {
  type        = bool
  default     = false
  description = "Issue the Phase 5 certificate and publish the play and rule subdomains."
}

variable "route53_profile" {
  type        = string
  default     = null
  description = "AWS CLI profile for the account that owns the public Route 53 hosted zone."

  validation {
    condition     = !var.enable_custom_domains || try(trimspace(var.route53_profile) != "", false)
    error_message = "Set route53_profile when enable_custom_domains is true."
  }
}

locals {
  route53_account_id = "927289246506"
  hosted_zone_id     = "Z0477964IYFJA1UQFN8V"
  play_hostname      = "play.builder-mahjong.click"
  rules_hostname     = "rule.builder-mahjong.click"
  custom_hostnames   = var.enable_custom_domains ? toset([local.play_hostname, local.rules_hostname]) : toset([])
}

provider "aws" {
  alias               = "dns"
  region              = "us-east-1"
  profile             = var.route53_profile
  allowed_account_ids = var.route53_profile == null ? [var.aws_account_id] : [local.route53_account_id]
}

resource "aws_acm_certificate" "phase5" {
  provider = aws.edge
  count    = var.enable_custom_domains ? 1 : 0

  domain_name               = local.play_hostname
  subject_alternative_names = [local.rules_hostname]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "acm" {
  provider = aws.dns
  for_each = local.custom_hostnames

  zone_id = local.hosted_zone_id
  name    = one([for option in aws_acm_certificate.phase5[0].domain_validation_options : option.resource_record_name if option.domain_name == each.key])
  type    = "CNAME"
  ttl     = 300
  records = [one([for option in aws_acm_certificate.phase5[0].domain_validation_options : option.resource_record_value if option.domain_name == each.key])]
}

resource "aws_acm_certificate_validation" "phase5" {
  provider = aws.edge
  count    = var.enable_custom_domains ? 1 : 0

  certificate_arn         = aws_acm_certificate.phase5[0].arn
  validation_record_fqdns = [for record in aws_route53_record.acm : record.fqdn]
}

resource "aws_route53_record" "site" {
  provider = aws.dns
  for_each = {
    for entry in setproduct(local.custom_hostnames, ["A", "AAAA"]) :
    "${entry[0]} ${entry[1]}" => { name = entry[0], type = entry[1] }
  }

  zone_id = local.hosted_zone_id
  name    = each.value.name
  type    = each.value.type

  alias {
    name                   = aws_cloudfront_distribution.validation.domain_name
    zone_id                = aws_cloudfront_distribution.validation.hosted_zone_id
    evaluate_target_health = false
  }
}
