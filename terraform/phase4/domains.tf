variable "enable_custom_domains" {
  type        = bool
  default     = false
  description = "Attach the Phase 5 custom hostname and Route 53 aliases."
}

variable "custom_domain" {
  type = object({
    name            = string
    certificate_arn = string
    hosted_zone_id  = string
  })
  default     = null
  description = "Custom hostname, us-east-1 ACM certificate ARN, and Route 53 hosted zone ID."

  validation {
    condition     = var.custom_domain == null ? true : can(regex("^arn:aws:acm:us-east-1:[0-9]{12}:certificate/", var.custom_domain.certificate_arn))
    error_message = "Use an ACM certificate issued in us-east-1 for the custom domain."
  }
}

resource "aws_route53_record" "validation" {
  for_each = var.enable_custom_domains && var.custom_domain != null ? toset(["A", "AAAA"]) : toset([])

  zone_id = var.custom_domain.hosted_zone_id
  name    = var.custom_domain.name
  type    = each.value

  alias {
    name                   = aws_cloudfront_distribution.validation.domain_name
    zone_id                = aws_cloudfront_distribution.validation.hosted_zone_id
    evaluate_target_health = false
  }
}
